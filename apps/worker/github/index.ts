import { Octokit } from "@octokit/rest";
import { db, schema } from "@repo/database";
import { createTraceAsync } from "@repo/opentelemetry/trace";
import type { JobGroups } from "@repo/queue";
import { getInstallationToken } from "@repo/util/github/auth";
import { extractTaskReferences } from "@repo/util/github/task-references";
import { and, eq, inArray } from "drizzle-orm";
import { postSayrComment } from "./comment";
import { handleBlockKeyword, handleCloseKeyword, handleLinkKeyword, type KeywordContext } from "./keywordActions";

export async function handleSayrKeywordParse(job: JobGroups["github"] & { type: "sayr_keyword_parse" }) {
	const traceAsync = createTraceAsync();
	const { text, eventType, number, owner, repoId, repo, merged, installationId, organizationId, categoryId } =
		job.payload;

	if (!organizationId || !categoryId) {
		return;
	}

	const org = await db.query.organization.findFirst({
		where: eq(schema.organization.id, organizationId),
		columns: { shortId: true },
	});

	const matches = await traceAsync("github.keyword.extract", async () => extractTaskReferences(text, org?.shortId), {
		description: "Extracting Sayr keywords from text",
		data: { repo, number, eventType },
		onSuccess: (result) => ({
			outcome: result.length ? "Keywords found" : "No keywords found",
			data: { matchCount: result.length },
		}),
	});

	if (!matches.length) return;

	const ctxBase: Omit<KeywordContext, "taskKey" | "message"> = {
		owner,
		repoId,
		repo,
		number,
		installationId,
		merged,
		orgId: organizationId,
		categoryId,
	};

	const summaryLines: string[] = [];
	const processed = new Set<string>();
	for (const m of matches) {
		const action = m.keyword.toLowerCase();
		const dedupeKey = `${action}:${m.taskKey}`;

		if (processed.has(dedupeKey)) {
			continue;
		}

		processed.add(dedupeKey);

		const ctx: KeywordContext = {
			...ctxBase,
			taskKey: m.taskKey,
			message: text,
		};

		await traceAsync(
			`github.keyword.${action.replace(/\s+/g, "_")}`,
			async () => {
				switch (action) {
					case "fixes":
					case "fixed":
					case "closes":
					case "closed":
					case "resolves":
					case "resolved": {
						const closeResult = await handleCloseKeyword(ctx);
						if (closeResult) summaryLines.push(closeResult);
						break;
					}
					case "blocked by":
						await handleBlockKeyword(ctx);
						summaryLines.push(`Marked as blocked by ${m.taskKey}`);
						break;
					case "ref":
					case "sayr": {
						const linkResult = await handleLinkKeyword(ctx);
						if (linkResult) summaryLines.push(linkResult);
						break;
					}
					default:
						break;
				}
			},
			{
				description: `Processing "${action}" keyword`,
				data: { taskKey: m.taskKey, keyword: action, repo, number },
			}
		);
	}
	if (!summaryLines.length) {
		await traceAsync("github.comment.skip", async () => {}, {
			description: "No actionable Sayr keywords found",
			data: { repo, number },
		});
		return;
	}
	const comment =
		`Sayr updates from this ${eventType}:\n` +
		summaryLines.map((l) => `• ${l}`).join("\n") +
		(merged ? "\n\nThis pull request has been merged." : "");

	await traceAsync("github.comment.post", () => postGithubComment({ ...ctxBase }, comment), {
		description: "Posting summary comment to GitHub",
		data: { repo, number, keywordCount: matches.length },
		onSuccess: () => ({
			outcome: "Comment posted",
			data: {
				comment: comment,
			},
		}),
	});
}

// --- GitHub comment summary (optional) ---
export async function postGithubComment(ctx: Omit<KeywordContext, "taskKey" | "message">, body: string) {
	const token = await getInstallationToken(ctx.installationId);
	const octokit = new Octokit({ auth: token });

	await octokit.issues.createComment({
		owner: ctx.owner,
		repo: ctx.repo,
		issue_number: ctx.number,
		body,
	});
}

export async function handleComment(job: JobGroups["github"] & { type: "issue_comment" }) {
	const traceAsync = createTraceAsync();
	const { owner, organizationId, number, repo, repoId, commentId, commentBody, user, userId, repo_private } =
		job.payload;

	// --------------------
	// Sanitize content (no uploads)
	// --------------------
	const sanitizedBody = commentBody.replace(/<(img|video|iframe|object|embed)[^>]*>/gi, "");

	if (!sanitizedBody.trim()) {
		return;
	}

	// --------------------
	// Find linked Sayr task
	// --------------------
	// Issue and PR numbers repeat across an organization's repositories, so the repository has to match too.
	// One repository can have several rows: it's connected once per category.
	const repositories = await db.query.githubRepository.findMany({
		where: and(
			eq(schema.githubRepository.organizationId, organizationId || ""),
			eq(schema.githubRepository.repoId, repoId)
		),
		columns: { id: true },
	});
	const repositoryIds = repositories.map((repository) => repository.id);
	if (repositoryIds.length === 0) return;

	const githubIssue = await traceAsync(
		"github.issue.link.lookup",
		() =>
			db.query.githubIssue.findFirst({
				where: (gi) =>
					and(
						eq(gi.organizationId, organizationId || ""),
						inArray(gi.repositoryId, repositoryIds),
						eq(gi.issueNumber, number)
					),
				with: { task: true },
			}),
		{
			description: "Looking up linked Sayr task for GitHub issue",
			data: { owner, organizationId, number },
		}
	);

	if (!githubIssue?.task) {
		const githubPullRequest = await traceAsync(
			"github.pull_request.lookup",
			() =>
				db.query.githubPullRequest.findFirst({
					where: (gi) =>
						and(
							eq(gi.organizationId, organizationId || ""),
							inArray(gi.repositoryId, repositoryIds),
							eq(gi.prNumber, number)
						),
					with: { task: true },
				}),
			{
				description: "Looking up linked Sayr task for GitHub pull request",
				data: { owner, organizationId, number },
			}
		);
		if (!githubPullRequest?.task) {
			return;
		}
		await traceAsync(
			"sayr.comment.sync",
			() =>
				postSayrComment(
					{
						taskKey: githubPullRequest?.task?.shortId || 0,
						orgId: githubPullRequest?.task?.organizationId || "",
						owner,
						repo,
						number,
						authorLogin: user,
						authorGithubId: userId,
						repo_private,
						externalCommentId: commentId,
						pull_request: true,
						repositoryId: githubPullRequest.repositoryId,
					},
					sanitizedBody
				),
			{
				description: "Posting GitHub comment to Sayr (PR)",
				data: {
					taskKey: githubPullRequest.task.shortId,
					commentId,
					user,
				},
			}
		);
		return;
	}

	// --------------------
	// Post comment to Sayr
	// (prefix + prosekit handled inside)
	// --------------------
	await traceAsync(
		"sayr.comment.sync",
		() =>
			postSayrComment(
				{
					taskKey: githubIssue.task.shortId || 0,
					orgId: githubIssue.task.organizationId,
					owner,
					repo,
					number,
					authorLogin: user,
					authorGithubId: userId,
					repo_private,
					externalCommentId: commentId,
					repositoryId: githubIssue.repositoryId,
				},
				sanitizedBody
			),
		{
			description: "Posting GitHub comment to Sayr",
			data: {
				taskKey: githubIssue.task.shortId,
				commentId,
				user,
			},
		}
	);
}

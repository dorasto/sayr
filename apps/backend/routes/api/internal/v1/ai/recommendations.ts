import { createHash } from "node:crypto";
import type { RequestyModelId } from "@repo/ai";
import { recommendationsPrompt } from "@repo/ai-prompts";
import {
	db,
	extractUserMentions,
	findSimilarTasks,
	getLabels,
	getReleases,
	getSimilarTaskDetails,
	getTaskById,
	getTaskTimeline,
	type schema,
	searchTasksByOrganization,
} from "@repo/database";
import { extractPlainText, isAiFeatureEnabled } from "@repo/util";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "@/index";
import { buildTimelineLine } from "../../../../../lib/ai/format-timeline";
import { checkAiFeatureAccess } from "../../../../../lib/ai/gate";
import {
	buildFrequencyEvidence,
	canSuggestLabel,
	isClosedStatus,
	isOpenRelease,
	isRelationPossible,
	mentionsPerson,
	optionRef,
	resolveOption,
	scoreOverlap,
	tokenize,
	uniqueIds,
} from "../../../../../lib/ai/recommendation-rules";
import { runAiStructuredFeature } from "../../../../../lib/ai/structured-runner";
import { errorResponse } from "../../../../../responses";

export const recommendationsRoute = new Hono<AppEnv>();

/**
 * Always a small, cheap model — this feature only ever classifies against
 * closed candidate lists, never generates or writes prose, so it doesn't
 * need a larger model's context/reasoning budget. Deliberately not exposed
 * via the per-feature model picker (`selectedModels`) — orgs cannot
 * override this.
 */
const RECOMMENDATIONS_MODEL: RequestyModelId = "mistral/mistral-small-latest";
const CACHE_TTL_SECONDS = 60 * 60 * 24;
/**
 * How many similar tasks to consider at most — both as relation
 * (duplicate/blocking/related) candidates and as the evidence base for
 * label/category suggestions ("N of these used label X"). Ranked by real
 * semantic similarity (task.embedding, pgvector) when the current task has
 * one, keeping only tasks that stand out from the rest of the org. Falls back
 * to a local word-overlap prefilter over a recent-tasks window when it
 * doesn't (not yet processed by the embed_task background job, or self-hosted
 * without the pgvector extension available).
 */
const NEIGHBOR_COUNT = 12;
/** How many recent org tasks to pull for the word-overlap fallback path. */
const RELATION_CANDIDATE_POOL_SIZE = 50;

/** How much of another task's or release's description the model sees. */
const EXCERPT_LENGTH = 200;

const PRIORITY_OPTIONS = ["low", "medium", "high", "urgent"] as const;
const RELATION_TYPES = ["related", "blocking", "duplicate"] as const;

const requestSchema = z.object({
	taskId: z.string().min(1),
	orgId: z.string().min(1),
	forceRefresh: z.boolean().optional(),
});

interface RecommendedStatus {
	value: "in-progress" | "done";
	reason: string;
}

interface RecommendationsResult {
	labelIds: string[];
	assigneeIds: string[];
	priority: string | null;
	categoryId: string | null;
	releaseId: string | null;
	relations: { taskId: string; type: string; title: string; shortId: number | null; reason?: string }[];
	status: RecommendedStatus | null;
	reasoning?: string;
	systemPrompt?: string;
	userPrompt?: string;
}

function emptyResult(): RecommendationsResult {
	return {
		labelIds: [],
		assigneeIds: [],
		priority: null,
		categoryId: null,
		releaseId: null,
		relations: [],
		status: null,
	};
}

/**
 * GitHub timeline events that count as "work has actually started" signal —
 * everything except an unlink (see the `github_branch_linked` special-case
 * below, which only counts a *link*, not a branch being removed).
 */
const IN_PROGRESS_SIGNAL_EVENTS = new Set<schema.taskTimelineType["eventType"]>([
	"github_branch_linked",
	"github_pr_linked",
	"github_pr_commit",
	"github_commit_ref",
	"task_mentioned",
]);

function isInProgressSignal(item: Awaited<ReturnType<typeof getTaskTimeline>>[number]): boolean {
	if (!IN_PROGRESS_SIGNAL_EVENTS.has(item.eventType)) return false;
	if (item.eventType === "github_branch_linked") {
		const d = item.toValue as { branch?: { deleted?: boolean } } | null;
		return !d?.branch?.deleted;
	}
	return true;
}

function isPrMergedSignal(item: Awaited<ReturnType<typeof getTaskTimeline>>[number]): boolean {
	if (item.eventType !== "github_pr_merged") return false;
	const d = item.toValue as { pullRequest?: { merged?: boolean } } | null;
	return d?.pullRequest?.merged !== false;
}

/**
 * Deterministic, rule-based status suggestion — not the LLM's job. Whether a
 * branch got linked, a commit landed, or a PR merged is a fact already
 * sitting in `taskTimeline`/`githubPullRequest`, not something worth
 * spending a model call (or risking a hallucinated "yes") to re-derive from
 * prose. Only ever looks at tasks sitting in a status where GitHub activity
 * is actually informative: backlog/todo → in-progress (work started
 * somewhere but the status hasn't caught up), todo/in-progress → done (the
 * linked PR merged).
 */
function computeStatusSuggestion(
	task: NonNullable<Awaited<ReturnType<typeof getTaskById>>>,
	timeline: Awaited<ReturnType<typeof getTaskTimeline>>
): RecommendedStatus | null {
	const suggestsInProgress = task.status === "backlog" || task.status === "todo";
	const suggestsDone = task.status === "todo" || task.status === "in-progress";
	if (!suggestsInProgress && !suggestsDone) return null;

	// Cheap out on the "done" case when the task's directly linked PR is
	// already known to be merged — no need to look at the timeline at all.
	if (suggestsDone && task.githubPullRequest?.merged) {
		const pr = task.githubPullRequest;
		return { value: "done", reason: `Linked PR #${pr.prNumber} ("${pr.title}") was merged` };
	}

	const labelMap = new Map<string, string>();
	const assigneeMap = new Map<string, string>();
	// Timeline is oldest → newest; walk newest-first so the reported reason
	// is the most recent signal, not the first one that ever happened.
	const reversed = [...timeline].reverse();

	if (suggestsDone) {
		const merged = reversed.find(isPrMergedSignal);
		if (merged) return { value: "done", reason: buildTimelineLine(merged, labelMap, assigneeMap) };
	}

	if (suggestsInProgress) {
		const activity = reversed.find(isInProgressSignal);
		if (activity) return { value: "in-progress", reason: buildTimelineLine(activity, labelMap, assigneeMap) };
	}

	return null;
}

interface Neighbor {
	id: string;
	title: string;
	shortId: number | null;
	status: string | null;
	excerpt: string;
	labelIds: string[];
	categoryId: string | null;
}

/** One-line start of a rich-text description, so the model isn't judging an option by its name alone. */
function excerpt(description: schema.NodeJSON | null | undefined): string {
	if (!description) return "";
	const text = extractPlainText(description).replace(/\s+/g, " ").trim();
	return text.length > EXCERPT_LENGTH ? `${text.slice(0, EXCERPT_LENGTH)}…` : text;
}

recommendationsRoute.post("/", async (c) => {
	const session = c.get("session");
	const recordWideError = c.get("recordWideError");

	if (!session?.userId) {
		return c.json(errorResponse("Unauthorized"), 401);
	}

	let body: z.infer<typeof requestSchema>;
	try {
		body = requestSchema.parse(await c.req.json());
	} catch {
		return c.json(errorResponse("Invalid request body"), 400);
	}
	const { taskId, orgId, forceRefresh } = body;

	const access = await checkAiFeatureAccess({ c, session, orgId, promptConfig: recommendationsPrompt });
	if (!access.ok) return access.response;

	// Per-kind toggles — there's no single "recommendations" master switch
	// beyond the org-wide AI disable/rate-limit checks already applied above;
	// each kind is independently opt-out (missing = enabled).
	const enabled = {
		labels: isAiFeatureEnabled(access.org.settings, "recommend-labels"),
		assignees: isAiFeatureEnabled(access.org.settings, "recommend-assignees"),
		priority: isAiFeatureEnabled(access.org.settings, "recommend-priority"),
		category: isAiFeatureEnabled(access.org.settings, "recommend-category"),
		release: isAiFeatureEnabled(access.org.settings, "recommend-release"),
		relations: isAiFeatureEnabled(access.org.settings, "recommend-relations"),
		status: isAiFeatureEnabled(access.org.settings, "recommend-status"),
	};

	if (!Object.values(enabled).some(Boolean)) {
		return c.json({ success: true, data: emptyResult() });
	}

	let task: Awaited<ReturnType<typeof getTaskById>>;
	try {
		task = await getTaskById(orgId, taskId);
	} catch (err) {
		await recordWideError({
			name: "ai.recommendations.fetch-failed",
			error: err,
			code: "AI_RECOMMENDATIONS_FETCH_FAILED",
			message: "Failed to fetch task data for recommendations",
			contextData: { taskId, orgId },
		});
		return c.json(errorResponse("Failed to load task data"), 500);
	}
	if (!task) {
		return c.json(errorResponse("Task not found"), 404);
	}

	const taskIsClosed = isClosedStatus(task.status);
	// GitHub activity decides the status suggestion and whether work has started (for labels).
	const timeline = !taskIsClosed && (enabled.status || enabled.labels) ? await getTaskTimeline(orgId, taskId) : [];
	// Someone is already on it: started, finished, assigned, or with linked GitHub work.
	const taskIsPickedUp =
		taskIsClosed ||
		task.status === "in-progress" ||
		(task.assignees ?? []).length > 0 ||
		Boolean(task.githubPullRequest) ||
		timeline.some(isInProgressSignal);

	const descriptionText = task.description ? extractPlainText(task.description) : "No description provided.";

	const mentionedUserIds = new Set(extractUserMentions(task.description));
	const taskText = `${task.title ?? ""}\n${descriptionText}`;

	// ---- Status: rule-based, computed independently of the LLM call below ----
	const statusSuggestion = enabled.status ? computeStatusSuggestion(task, timeline) : null;

	// ---- Nearest-neighbor tasks: relation candidates + label/category evidence ----
	// Computed once, up front — both the relations kind and the evidence lines
	// appended to the labels/category sections below read from this same set.
	let neighbors: Neighbor[] = [];
	if (enabled.relations || enabled.labels || enabled.category) {
		// Tasks already linked to this one, including its parent and subtasks.
		const alreadyRelatedIds = new Set(
			[
				...(task.relations ?? []).map((r) => r.task?.id),
				task.parent?.id,
				...(task.subtasks ?? []).map((s) => s.id),
			].filter(Boolean)
		);
		let candidates: { id: string; title: string; shortId: number | null }[] = [];

		if (task.embedding) {
			// Real semantic nearest-neighbors across every task in the org, via
			// pgvector — pull a few extra to absorb any that turn out to already
			// be related, then trim back down to NEIGHBOR_COUNT.
			const similar = await findSimilarTasks(orgId, task.embedding, {
				excludeTaskId: taskId,
				limit: NEIGHBOR_COUNT + alreadyRelatedIds.size,
			});
			candidates = similar
				.filter((t) => !alreadyRelatedIds.has(t.id))
				.slice(0, NEIGHBOR_COUNT)
				.map((t) => ({ id: t.id, title: t.title ?? "", shortId: t.shortId }));
		} else {
			// Fallback: this task has no embedding yet (not yet processed by the
			// embed_task background job, or self-hosted without pgvector) — cheap
			// local word-overlap prefilter over a recent-tasks window instead of
			// going silent.
			const pool = await searchTasksByOrganization(orgId, undefined, RELATION_CANDIDATE_POOL_SIZE);
			const sourceWords = tokenize(`${task.title ?? ""} ${descriptionText}`);
			candidates = pool
				.filter((t) => t.id !== taskId && t.title && !alreadyRelatedIds.has(t.id))
				.map((t) => ({
					id: t.id,
					title: t.title ?? "",
					shortId: t.shortId,
					score: scoreOverlap(sourceWords, t.title ?? ""),
				}))
				.filter((t) => t.score > 0)
				.sort((a, b) => b.score - a.score)
				.slice(0, NEIGHBOR_COUNT)
				.map(({ id, title, shortId }) => ({ id, title, shortId }));
		}

		if (candidates.length > 0) {
			const meta = await getSimilarTaskDetails(
				orgId,
				candidates.map((t) => t.id)
			);
			neighbors = candidates.map((t) => ({
				...t,
				status: meta.get(t.id)?.status ?? null,
				excerpt: excerpt(meta.get(t.id)?.description),
				labelIds: meta.get(t.id)?.labelIds ?? [],
				categoryId: meta.get(t.id)?.categoryId ?? null,
			}));
		}
	}

	// ---- Assemble candidate data + prompt sections, only for enabled kinds ----
	const currentLabels = (task.labels ?? []).map((l) => l.name).join(", ");
	const currentAssignees = (task.assignees ?? []).map((a) => a.displayName || a.name || "Unknown").join(", ");
	const sections: string[] = [
		`Title: ${task.title}`,
		`Description:\n${descriptionText}`,
		`Current state:\n- Status: ${task.status}\n- Labels: ${currentLabels || "none"}\n- Assignees: ${currentAssignees || "none"}`,
	];
	const shape: Record<string, z.ZodTypeAny> = {};
	const hintParts: string[] = [];

	let candidateLabels: schema.labelType[] = [];
	if (enabled.labels) {
		const allLabels = await getLabels(orgId);
		const existingIds = new Set((task.labels ?? []).map((l) => l.id));
		candidateLabels = allLabels.filter((l) => !existingIds.has(l.id) && canSuggestLabel(l.name, taskIsPickedUp));
		if (candidateLabels.length > 0) {
			let labelSection = `Available labels (pick zero or more):\n${candidateLabels.map((l, i) => `- ${optionRef("L", i)}: ${l.name}`).join("\n")}`;
			const evidence = buildFrequencyEvidence(
				neighbors,
				(n) => n.labelIds,
				candidateLabels.map((l) => ({ id: l.id, name: l.name }))
			);
			if (evidence) labelSection += `\n\n${evidence}`;
			sections.push(labelSection);
			shape.labels = z.array(z.object({ label: z.string(), reason: z.string().optional() })).default([]);
			hintParts.push('"labels": {"reason": string, "label": string}[]');
		}
	}

	let candidateAssignees: { id: string; name: string }[] = [];
	if (enabled.assignees && !taskIsClosed) {
		const existingIds = new Set((task.assignees ?? []).map((a) => a.id));
		candidateAssignees = (access.org.members ?? [])
			.filter((m) => !existingIds.has(m.user.id) && m.user.role !== "system")
			.filter((m) => mentionedUserIds.has(m.user.id) || mentionsPerson(taskText, [m.user.displayName, m.user.name]))
			.map((m) => ({ id: m.user.id, name: m.user.displayName || m.user.name || "Unknown" }));
		if (candidateAssignees.length > 0) {
			sections.push(
				`People this task mentions (pick zero or more, only if the text says they should do the work):\n${candidateAssignees.map((a, i) => `- ${optionRef("P", i)}: ${a.name}`).join("\n")}`
			);
			shape.assignees = z.array(z.string()).default([]);
			hintParts.push('"assignees": string[]');
		}
	}

	// Priority, category and release are only suggested while they're empty. Asked to review a value someone
	// already chose, the model nearly always swaps it for another one.
	if (enabled.priority && !taskIsClosed && task.priority === "none") {
		sections.push(`Priority: not set. Options: ${PRIORITY_OPTIONS.join(", ")}`);
		shape.priority = z.enum(PRIORITY_OPTIONS).nullable().default(null);
		hintParts.push('"priority": "low"|"medium"|"high"|"urgent"|null');
	}

	let candidateCategories: schema.categoryType[] = [];
	if (enabled.category && !task.category) {
		candidateCategories = await db.query.category.findMany({ where: (cat) => eq(cat.organizationId, orgId) });
		if (candidateCategories.length > 0) {
			let categorySection = `Available categories (pick one or none):\n${candidateCategories.map((cat, i) => `- ${optionRef("C", i)}: ${cat.name}`).join("\n")}`;
			const evidence = buildFrequencyEvidence(
				neighbors,
				(n) => (n.categoryId ? [n.categoryId] : []),
				candidateCategories.map((cat) => ({ id: cat.id, name: cat.name }))
			);
			if (evidence) categorySection += `\n\n${evidence}`;
			sections.push(categorySection);
			shape.category = z.string().nullable().default(null);
			hintParts.push('"category": string|null');
		}
	}

	let candidateReleases: schema.releaseType[] = [];
	if (enabled.release && !task.releaseId) {
		candidateReleases = (await getReleases(orgId)).filter(isOpenRelease);
		if (candidateReleases.length > 0) {
			sections.push(
				`Available releases (pick one or none):\n${candidateReleases
					.map((r, i) => {
						const about = excerpt(r.description);
						return `- ${optionRef("R", i)}: ${r.name} (${r.status})${about ? ` About: ${about}` : ""}`;
					})
					.join("\n")}`
			);
			shape.release = z.string().nullable().default(null);
			hintParts.push('"release": string|null');
		}
	}

	let candidateRelationTasks: Neighbor[] = [];
	if (enabled.relations) {
		// Already computed above — real semantic nearest-neighbors when this
		// task has an embedding, word-overlap fallback otherwise.
		candidateRelationTasks = neighbors;

		if (candidateRelationTasks.length > 0) {
			sections.push(
				`Other tasks in this organisation (classify zero or more as related/blocking/duplicate):\n${candidateRelationTasks
					.map(
						(t, i) => `- ${optionRef("T", i)}: ${t.title} (${t.status})${t.excerpt ? ` About: ${t.excerpt}` : ""}`
					)
					.join("\n")}`
			);
			shape.relations = z
				.array(z.object({ task: z.string(), reason: z.string().optional(), type: z.enum(RELATION_TYPES) }))
				.default([]);
			hintParts.push('"relations": {"task": string, "reason": string, "type": "related"|"blocking"|"duplicate"}[]');
		}
	}

	if (hintParts.length === 0) {
		// Every LLM-backed kind had nothing to offer (no labels/other
		// members/releases/etc. in this org) — nothing to ask the model, skip
		// the call entirely. Status is computed separately above and still
		// applies here since it never depended on the LLM.
		return c.json({ success: true, data: { ...emptyResult(), status: statusSuggestion } });
	}

	shape.reasoning = z.string().optional();
	const resultSchema = z.object(shape);
	const userPrompt = sections.join("\n\n");
	const responseFormatHint = `{"reasoning": string, ${hintParts.join(", ")}}`;

	// Content-keyed on the assembled prompt, which already reflects the task's
	// content AND every enabled kind's candidate set — a changed toggle, a
	// new label/member/release, or an edited task all naturally produce a
	// different key rather than needing explicit invalidation.
	const contentHash = createHash("sha256").update(recommendationsPrompt.systemPrompt).update(userPrompt).digest("hex");
	const cacheKey = `ai:recommendations:${taskId}:${contentHash}`;

	const result = await runAiStructuredFeature({
		promptConfig: recommendationsPrompt,
		systemPrompt: recommendationsPrompt.systemPrompt,
		responseFormatHint,
		userPrompt,
		model: RECOMMENDATIONS_MODEL,
		schema: resultSchema,
		session: { userId: session.userId },
		orgId,
		targetId: taskId,
		cacheKey,
		cacheTtlSeconds: CACHE_TTL_SECONDS,
		forceRefresh,
		buildClickhouseMetadata: (r) => {
			const parsed = r as Record<string, unknown>;
			return {
				label_count: (parsed.labels as unknown[] | undefined)?.length ?? 0,
				assignee_count: (parsed.assignees as string[] | undefined)?.length ?? 0,
				relation_count: (parsed.relations as unknown[] | undefined)?.length ?? 0,
			};
		},
	});

	if (!result.ok) {
		return c.json(errorResponse("Failed to generate recommendations", result.error), 502);
	}

	// The schema is built dynamically per-call, so its inferred type can't
	// carry specific keys statically — cast to a loose record and validate
	// every id-bearing field back against the real candidate sets below
	// (the schema only constrained shape, not that ids/types are genuine).
	const data = result.data as Record<string, unknown>;

	const suggestedLabels = (data.labels as { label: string }[] | undefined) ?? [];
	const labelIds = uniqueIds(suggestedLabels.map((l) => resolveOption("L", l.label, candidateLabels)));
	const suggestedAssignees = (data.assignees as string[] | undefined) ?? [];
	const assigneeIds = uniqueIds(suggestedAssignees.map((ref) => resolveOption("P", ref, candidateAssignees)));
	const priority = PRIORITY_OPTIONS.find((option) => option === data.priority) ?? null;
	const categoryId = resolveOption("C", data.category, candidateCategories)?.id ?? null;
	const releaseId = resolveOption("R", data.release, candidateReleases)?.id ?? null;
	const relations: RecommendationsResult["relations"] = [];
	for (const r of (data.relations as { task: string; type: string; reason?: string }[] | undefined) ?? []) {
		const candidate = resolveOption("T", r.task, candidateRelationTasks);
		if (!candidate || !isRelationPossible(r.type, task.status, candidate.status)) continue;
		if (relations.some((other) => other.taskId === candidate.id)) continue;
		relations.push({
			taskId: candidate.id,
			type: r.type,
			title: candidate.title,
			shortId: candidate.shortId,
			reason: r.reason,
		});
	}

	const response: RecommendationsResult = {
		labelIds,
		assigneeIds,
		priority,
		categoryId,
		releaseId,
		relations,
		status: statusSuggestion,
		reasoning: data.reasoning as string | undefined,
		systemPrompt: recommendationsPrompt.systemPrompt,
		userPrompt,
	};

	return c.json({ success: true, data: response });
});

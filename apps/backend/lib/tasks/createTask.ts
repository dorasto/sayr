import { Octokit } from "@octokit/rest";
import {
	addLogEventTask,
	createTask,
	db,
	getOrganizationMembers,
	getTaskById,
	isTaskEmbeddingAllowedForOrg,
	schema,
	toPublicTask,
} from "@repo/database";
import { getEditionCapabilities } from "@repo/edition";
import { createTraceAsync } from "@repo/opentelemetry/trace";
import { enqueue } from "@repo/queue";
import { getInstallationToken } from "@repo/util/github/auth";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { emitEvent } from "@/clickhouse";
import { prosekitJSONToMarkdown } from "@/prosekit/markdown";
import { resolveMentionLinksForGithub } from "@/prosekit/resolveMentions";
import {
	findClientBysseId,
	findSSEClientsByUserId,
	sseBroadcastIndividual,
	sseBroadcastPublic,
	sseBroadcastToRoom,
} from "@/routes/events";
import type { ServerEventBaseMessage } from "@/routes/events/types";
import { SAYR_TASK_LINK_MARKER_PREFIX, tracePublicOrgAccessCheck } from "@/util";
import { resolveNewTaskVisibility } from "./visibility";

/** An id passed to `createTaskService` can't be used: usually it isn't this organization's. Nothing has been written when it's thrown. */
export class InvalidTaskReferenceError extends Error {
	/** 404 for a single missing record, 400 for a list with invalid ids or a parent that can't take subtasks. */
	readonly status: 400 | 404;
	constructor(message: string, status: 400 | 404) {
		super(message);
		this.name = "InvalidTaskReferenceError";
		this.status = status;
	}
}

export interface CreateTaskServiceParams {
	orgId: string;
	/** Who performed the action (timeline links, analytics). */
	actorUserId: string | undefined;
	/** The task's creator, when that isn't the actor (e.g. the GitHub worker acting for an issue's author). */
	createdByUserId?: string;
	input: {
		title: string;
		description?: schema.NodeJSON;
		status?: schema.taskType["status"];
		priority?: schema.taskType["priority"];
		category?: string | null;
		releaseId?: string | null;
		parentId?: string | null;
		/** Only "public" makes the task public, and only while the org's public page is on. */
		visible?: unknown;
		labelIds?: string[];
		assigneeIds?: string[];
	};
	/** Adds an `integration` timeline event ahead of the `created` one. */
	integrationEvent?: Record<string, unknown>;
	/** SSE client to leave out of the broadcast (the browser tab that made the request). */
	sseClientId?: string;
	/** Set when the task itself came from a GitHub issue, so it doesn't open a duplicate one. */
	skipGithubSync?: boolean;
}

/** Every id comes from the caller, so each must belong to this organization, never another tenant's. */
async function assertReferencesInOrg(orgId: string, input: CreateTaskServiceParams["input"]) {
	const { parentId, releaseId, category, labelIds = [], assigneeIds = [] } = input;

	if (parentId) {
		const parent = await db.query.task.findFirst({
			where: (t) => and(eq(t.id, parentId), eq(t.organizationId, orgId)),
			columns: { id: true, parentId: true },
		});
		if (!parent) throw new InvalidTaskReferenceError("Parent task not found.", 404);
		// Same rule as `setTaskParent`: subtasks are one level deep.
		if (parent.parentId) {
			throw new InvalidTaskReferenceError(
				"The parent is already a subtask. Subtasks can only be one level deep.",
				400
			);
		}
	}
	if (releaseId) {
		const release = await db.query.release.findFirst({
			where: (r) => and(eq(r.id, releaseId), eq(r.organizationId, orgId)),
			columns: { id: true },
		});
		if (!release) throw new InvalidTaskReferenceError("Release not found.", 404);
	}
	if (category) {
		const found = await db.query.category.findFirst({
			where: (cat) => and(eq(cat.id, category), eq(cat.organizationId, orgId)),
			columns: { id: true },
		});
		if (!found) throw new InvalidTaskReferenceError("Category not found.", 404);
	}
	if (labelIds.length > 0) {
		const found = await db.query.label.findMany({
			where: (l) => and(eq(l.organizationId, orgId), inArray(l.id, labelIds)),
			columns: { id: true },
		});
		const known = new Set(found.map((l) => l.id));
		const missing = labelIds.filter((id) => !known.has(id));
		if (missing.length > 0) {
			throw new InvalidTaskReferenceError(`Labels not found in this organization: ${missing.join(", ")}`, 400);
		}
	}
	if (assigneeIds.length > 0) {
		const members = new Set((await getOrganizationMembers(orgId)).map((m) => m.userId));
		const missing = assigneeIds.filter((id) => !members.has(id));
		if (missing.length > 0) {
			throw new InvalidTaskReferenceError(`Not members of this organization: ${missing.join(", ")}`, 400);
		}
	}
}

/**
 * Opens a GitHub issue for a new public task when the org has a repository linked to its category (or a catch-all).
 * Returns whether an issue was opened and linked.
 */
async function createGithubIssueForTask(
	orgId: string,
	task: NonNullable<Awaited<ReturnType<typeof getTaskById>>>
): Promise<boolean> {
	const categoryId = task.category;
	const linkedRepository = (category: string | null) =>
		db.query.githubRepository.findFirst({
			where: and(
				eq(schema.githubRepository.organizationId, orgId),
				category ? eq(schema.githubRepository.categoryId, category) : isNull(schema.githubRepository.categoryId),
				eq(schema.githubRepository.enabled, true)
			),
		});
	const repository = (categoryId ? await linkedRepository(categoryId) : undefined) ?? (await linkedRepository(null));
	if (!repository) return false;

	const org = await db.query.organization.findFirst({ where: eq(schema.organization.id, orgId) });
	if (!org) return false;

	const octokit = new Octokit({ auth: await getInstallationToken(repository.installationId) });
	const { data: repoInfo } = await octokit.request("GET /repositories/{repository_id}", {
		repository_id: repository.repoId,
	});

	const description = task.description
		? prosekitJSONToMarkdown(await resolveMentionLinksForGithub(task.description, orgId))
		: "";
	const sayrTaskUrl = `https://${org.slug}.${process.env.VITE_ROOT_DOMAIN}/${task.shortId}`;
	const { data: issue } = await octokit.request("POST /repos/{owner}/{repo}/issues", {
		owner: repoInfo.owner.login,
		repo: repoInfo.name,
		title: task.title ?? "",
		body: `↪ From Sayr task ${sayrTaskUrl}\n\n${SAYR_TASK_LINK_MARKER_PREFIX}${task.id} -->\n\n---\n\n${description}`,
	});

	await db.insert(schema.githubIssue).values({
		repositoryId: repository.id,
		issueNumber: issue.number,
		issueUrl: issue.html_url,
		taskId: task.id,
		organizationId: orgId,
	});
	return true;
}

/**
 * Creates a task as an organization member. Shared by the web app's `/create` route, `POST /v1/me/task` and the MCP
 * `create_task` tool, so all three apply the same visibility rule and fire the same side effects (timeline, live
 * updates, GitHub issue, analytics, search embedding).
 *
 * Permission checks stay in each caller. Throws `InvalidTaskReferenceError` before writing anything if an id isn't
 * this organization's. Returns `null` if the insert returned no row.
 */
export async function createTaskService(params: CreateTaskServiceParams) {
	const { orgId, actorUserId, integrationEvent, sseClientId, skipGithubSync } = params;
	const traceAsync = createTraceAsync();
	const creatorId = params.createdByUserId ?? actorUserId;
	const input = {
		...params.input,
		labelIds: [...new Set(params.input.labelIds ?? [])],
		assigneeIds: [...new Set(params.input.assigneeIds ?? [])],
	};
	const { title, description, status, priority, category, releaseId, parentId, labelIds, assigneeIds } = input;

	await assertReferencesInOrg(orgId, input);
	const visible = resolveNewTaskVisibility(input.visible, await tracePublicOrgAccessCheck(orgId, "enablePublicPage"));

	// One transaction: a failed write leaves no half-created task behind for a caller's retry to duplicate.
	const task = await traceAsync(
		"task.create.insert",
		() =>
			db.transaction(async (tx) => {
				const row = await createTask(
					orgId,
					{ title, description, status, priority, category, releaseId, visible, parentId },
					creatorId,
					tx
				);
				if (!row) return null;

				if (labelIds.length > 0) {
					await tx
						.insert(schema.taskLabelAssignment)
						.values(labelIds.map((labelId) => ({ taskId: row.id, organizationId: orgId, labelId })));
				}
				if (assigneeIds.length > 0) {
					await tx
						.insert(schema.taskAssignee)
						.values(assigneeIds.map((userId) => ({ taskId: row.id, organizationId: orgId, userId })));
				}
				if (integrationEvent) {
					await addLogEventTask(row.id, orgId, "integration", null, integrationEvent, creatorId, undefined, tx);
				}
				await addLogEventTask(
					row.id,
					orgId,
					"created",
					null,
					{ status, priority, title, labels: labelIds, assignees: assigneeIds },
					creatorId,
					description,
					tx
				);
				// Created as a subtask: log it on both the child and the parent.
				if (parentId) {
					await addLogEventTask(row.id, orgId, "parent_added", null, parentId, actorUserId, undefined, tx);
					await addLogEventTask(parentId, orgId, "subtask_added", null, row.id, actorUserId, undefined, tx);
				}
				return row;
			}),
		{
			description: "Creating task record with its labels, assignees and timeline events",
			data: {
				orgId,
				title,
				status,
				priority,
				category,
				releaseId,
				visible,
				parentId,
				labelCount: labelIds.length,
				assigneeCount: assigneeIds.length,
			},
		}
	);
	if (!task) return null;

	const taskWithData = await traceAsync("task.create.refetch", () => getTaskById(orgId, task.id), {
		description: "Fetching created task with relations",
	});

	await traceAsync(
		"task.create.broadcast",
		async () => {
			const found = findClientBysseId(sseClientId);
			const data = { type: "CREATE_TASK" as ServerEventBaseMessage["type"], data: taskWithData };

			sseBroadcastToRoom(orgId, "tasks", data, found?.id);
			// Only public tasks go to the public room, and only in their public projection.
			if (taskWithData?.visible === "public") {
				sseBroadcastPublic(orgId, { ...data, data: toPublicTask(taskWithData) }, found?.id);
			}

			const members = await getOrganizationMembers(orgId);
			members.forEach((member) => {
				const clients = findSSEClientsByUserId(member.userId);
				clients.forEach(
					(client) =>
						client.id !== sseClientId && client.channel !== "tasks" && sseBroadcastIndividual(client, data, orgId)
				);
			});
		},
		{ description: "Broadcasting new task to clients" }
	);

	// If created as a subtask, broadcast an update to the parent so other clients see the new subtask count
	if (parentId) {
		await traceAsync(
			"task.create.broadcast_parent",
			async () => {
				const parentWithData = await getTaskById(orgId, parentId);
				if (!parentWithData) return;
				const found = findClientBysseId(sseClientId);
				const parentUpdate = { type: "UPDATE_TASK" as ServerEventBaseMessage["type"], data: parentWithData };
				sseBroadcastToRoom(orgId, `tasks;task:${parentId}`, parentUpdate, found?.id, true);
			},
			{ description: "Broadcasting parent task update for new subtask", data: { parentId } }
		);
	}

	// Private tasks are never sent to GitHub.
	if (!skipGithubSync && taskWithData?.visible === "public") {
		try {
			const linked = await traceAsync(
				"task.create.github_sync",
				() => createGithubIssueForTask(orgId, taskWithData),
				{
					description: "Syncing task to GitHub (if linked)",
					data: { orgId, category, taskId: task.id },
				}
			);
			// The CREATE_TASK above went out before the link existed.
			const linkedTask = linked ? await getTaskById(orgId, task.id) : null;
			if (linkedTask) {
				const update = { type: "UPDATE_TASK" as ServerEventBaseMessage["type"], data: linkedTask };
				sseBroadcastToRoom(orgId, `tasks;task:${task.id}`, update, undefined, true);
				// Checked again: it may have been made private while GitHub was responding.
				if (linkedTask.visible === "public") {
					sseBroadcastPublic(orgId, { ...update, data: toPublicTask(linkedTask) });
				}
			}
		} catch (err) {
			// The task already exists: failing the request here would make callers retry and create a duplicate.
			console.error("[task.create] Failed to create GitHub issue", { orgId, taskId: task.id, error: err });
		}
	}

	emitEvent({
		event_type: "task.created",
		actor_id: actorUserId ?? "",
		target_id: task.id,
		org_id: orgId,
		metadata: { status, priority, source: "member" },
	});

	// Fire-and-forget: generates the task's semantic-search embedding in the background
	// (apps/worker/main/embed-task.ts). Cloud-only: self-hosted editions never populate task.embedding, so
	// recommendations fall back to the local word-overlap heuristic there instead.
	// Skipped unless the org's plan and AI settings allow it — the embedding sends task text to the AI provider.
	if (getEditionCapabilities().semanticSearchEnabled) {
		isTaskEmbeddingAllowedForOrg(orgId)
			.then((allowed) =>
				allowed ? enqueue("main", { type: "embed_task", payload: { orgId, taskId: task.id } }) : undefined
			)
			.catch((err) => {
				console.error("[task.create] Failed to enqueue embed_task job:", err);
			});
	}

	return { task, taskWithData };
}

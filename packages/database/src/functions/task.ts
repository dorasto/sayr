import { isAiAllowedForOrg } from "@repo/edition";
import { isAiFeatureEnabled, resolveOrgAiStatus } from "@repo/util";
import { and, asc, count, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { NodeJSON } from "../../schema";
import { taskComment } from "../../schema/taskComment.schema";
import { taskRelation } from "../../schema/taskRelation.schema";
import { taskTimeline } from "../../schema/taskTimeline.schema";
import { db, schema } from "..";
import { userSummaryColumns } from "./index";
import { toPublicPullRequest } from "./release";

/**
 * Retrieves all tasks for a given project including their full label information.
 *
 * @param orgId - The ID of the organization.
 * @param projectId - The project ID for which to fetch tasks.
 * @returns An array of tasks, each enriched with their associated labels.
 *
 * NOTE: The returned objects include `labels` as full `label` objects,
 * not join table rows.
 *
 * @example
 * ```ts
 * const tasks = await getTasksByOrganizationId("org_123");
 * tasks.forEach(task => {
 *   console.log("Task:", task.title);
 *   task.labels.forEach(label =>
 *     console.log(`  Label: ${label.name} - ${label.color}`)
 *   );
 * });
 * ```
 */
export async function getTasksByOrganizationId(orgId: string): Promise<schema.TaskWithLabels[]> {
	const tasks = await db.query.task.findMany({
		where: (t) => eq(t.organizationId, orgId),

		with: {
			labels: {
				with: {
					label: true,
				},
			},
			createdBy: {
				columns: userSummaryColumns,
			},
			assignees: {
				with: {
					user: {
						columns: userSummaryColumns,
					},
				},
			},
			githubIssue: {},
			githubPullRequest: {},
		},

		extras: {
			commentCount: sql<number>`(
                select count(*)
                from ${taskComment} tc
                where tc.task_id = task.id
            )`.as("comment_count"),
		},
	});

	return tasks.map((task) => ({
		...task,
		labels: task.labels.map((l) => l.label),
		assignees: task.assignees.map((a) => a.user),
	})) as schema.TaskWithLabels[];
}

/**
 * Fetches a task by its short numeric identifier within a given project and organization.
 *
 * This query eagerly loads related entities:
 * - `labels` (with the full label object)
 * - `createdBy` (id, name, image only)
 * - `assignees` (with basic user info)
 * - `timeline` (with actor info)
 *
 * The returned task object is normalized so that:
 * - `labels` → an array of label objects (instead of assignment records).
 * - `assignees` → an array of user objects (instead of assignment records).
 *
 * @param orgId - The ID of the organization the task belongs to.
 * @param shortId - The short numeric identifier of the task (e.g. project-scoped).
 * @returns A promise that resolves to the task object with related data, or `null` if not found.
 *
 * @example
 * ```ts
 * const task = await getTaskByShortId("org_123", "proj_456", 42);
 * if (task) {
 *   console.log("Found task:", task.title, "labels:", task.labels);
 * } else {
 *   console.log("Task not found");
 * }
 * ```
 */

/** The other end of a task relation, as selected by getTaskById / getTaskByShortId. */
type RelatedTaskSummary = {
	id: string;
	shortId: number | null;
	title: string | null;
	status: string;
	visible: schema.taskType["visible"];
};

/** Minimal shape `toPublicTask` needs — satisfied by both getTaskById and getTaskByShortId results. */
type PublicTaskInput = {
	labels: ({ visible: string } | null)[];
	parent?: { visible: string } | null;
	parentId?: string | null;
	subtasks?: { visible: string }[];
	subtaskCount?: number;
	relations?: { task: { visible: string } }[];
	githubPullRequest?: schema.githubPullRequestType | null;
	relationsAsSource?: unknown;
	relationsAsTarget?: unknown;
};

/**
 * Projects an internal task (getTaskById / getTaskByShortId shape) down to
 * what anonymous callers may see — used for every public SSE broadcast and
 * the public portal loader:
 * - labels: public ones only
 * - parent / parentId: kept only when the parent task is itself public
 * - subtasks / subtaskCount / relations: only entries whose other task is public
 * - raw relationsAsSource / relationsAsTarget join rows: dropped
 * - linked PR: body blanked (see `toPublicPullRequest`)
 *
 * Does NOT check the task's own visibility — callers must only pass public tasks.
 */
export function toPublicTask<T extends PublicTaskInput>(task: T): Omit<T, "relationsAsSource" | "relationsAsTarget"> {
	const { relationsAsSource: _source, relationsAsTarget: _target, ...rest } = task;
	const isPublic = (entry: { visible: string } | null | undefined) => entry?.visible === "public";
	const subtasks = rest.subtasks?.filter(isPublic);
	return {
		...rest,
		labels: rest.labels.filter(isPublic),
		parent: isPublic(rest.parent) ? rest.parent : null,
		parentId: isPublic(rest.parent) ? rest.parentId : null,
		...(subtasks && { subtasks, subtaskCount: subtasks.length }),
		...(rest.relations && { relations: rest.relations.filter((relation) => isPublic(relation.task)) }),
		...(rest.githubPullRequest && { githubPullRequest: toPublicPullRequest(rest.githubPullRequest) }),
	} as Omit<T, "relationsAsSource" | "relationsAsTarget">;
}

/**
 * Normalizes eagerly-loaded relationsAsSource / relationsAsTarget into the
 * unified TaskRelationWithTarget[] format used by the frontend.
 */
function normalizeTaskRelations(
	asSource: {
		id: string;
		type: string;
		targetTask: RelatedTaskSummary;
		createdBy?: schema.UserSummary | null;
	}[],
	asTarget: {
		id: string;
		type: string;
		sourceTask: RelatedTaskSummary;
		createdBy?: schema.UserSummary | null;
	}[]
): (schema.TaskRelationWithTarget & { task: RelatedTaskSummary })[] {
	return [
		...asSource.map((r) => ({
			id: r.id,
			type: r.type as schema.TaskRelationWithTarget["type"],
			direction: "source" as const,
			task: r.targetTask,
			createdBy: r.createdBy ?? null,
		})),
		...asTarget.map((r) => ({
			id: r.id,
			type: r.type as schema.TaskRelationWithTarget["type"],
			direction: "target" as const,
			task: r.sourceTask,
			createdBy: r.createdBy ?? null,
		})),
	];
}

export async function getTaskByShortId(
	orgId: string,
	shortId: number,
	visible?: "public" | "private"
): Promise<schema.TaskWithLabels | null> {
	const task = await db.query.task.findFirst({
		where: (t) =>
			and(eq(t.organizationId, orgId), eq(t.shortId, shortId), visible ? eq(t.visible, visible) : undefined),
		with: {
			labels: {
				with: {
					label: {
						where: visible ? eq(schema.label.visible, visible) : undefined,
					},
				},
			},
			createdBy: { columns: userSummaryColumns },
			assignees: {
				with: { user: { columns: userSummaryColumns } },
			},
			githubIssue: {},
			githubPullRequest: {},
			parent: {
				columns: { id: true, shortId: true, title: true, status: true, visible: true },
			},
			subtasks: {
				columns: { id: true, visible: true },
			},
			relationsAsSource: {
				with: {
					targetTask: { columns: { id: true, shortId: true, title: true, status: true, visible: true } },
					createdBy: { columns: userSummaryColumns },
				},
			},
			relationsAsTarget: {
				with: {
					sourceTask: { columns: { id: true, shortId: true, title: true, status: true, visible: true } },
					createdBy: { columns: userSummaryColumns },
				},
			},
		},
	});

	if (!task) return null;

	const normalized = {
		...task,
		labels: task.labels.map((assignment) => assignment.label).filter(Boolean),
		assignees: task.assignees.map((assignment) => assignment.user),
		parent: task.parent ?? null,
		subtaskCount: task.subtasks?.length ?? 0,
		relations: normalizeTaskRelations(task.relationsAsSource, task.relationsAsTarget),
	};
	// "public" mode serves anonymous callers: strip private parent/relations/subtasks too, not just labels.
	return (visible === "public" ? toPublicTask(normalized) : normalized) as schema.TaskWithLabels;
}

/**
 * Fetches a task by its unique string identifier within a given project and organization.
 *
 * This query eagerly loads related entities:
 * - `labels` (with the full label object)
 * - `createdBy` (id, name, image only)
 * - `assignees` (with basic user info)
 * - `timeline` (with actor info)
 *
 * The returned task object is normalized so that:
 * - `labels` → an array of label objects (instead of assignment records).
 * - `assignees` → an array of user objects (instead of assignment records).
 *
 * @param orgId - The ID of the organization the task belongs to.
 * @param Id - The unique task ID.
 * @returns A promise that resolves to the task object with related data, or `null` if not found.
 *
 * @example
 * ```ts
 * const task = await getTaskById("org_123", "proj_456", "task_abcdef");
 * if (task) {
 *   console.log("Found task:", task.title, "assignees:", task.assignees);
 * } else {
 *   console.log("Task not found");
 * }
 * ```
 */
export async function getTaskById(orgId: string, Id: string) {
	const task = await db.query.task.findFirst({
		where: (t) => and(eq(t.organizationId, orgId), eq(t.id, Id)),
		with: {
			labels: { with: { label: true } },
			createdBy: { columns: userSummaryColumns },
			assignees: {
				with: { user: { columns: userSummaryColumns } },
			},
			githubIssue: {},
			githubPullRequest: {},
			parent: {
				columns: { id: true, shortId: true, title: true, status: true, visible: true },
			},
			subtasks: {
				columns: { id: true, visible: true },
			},
			relationsAsSource: {
				with: {
					targetTask: { columns: { id: true, shortId: true, title: true, status: true, visible: true } },
					createdBy: { columns: userSummaryColumns },
				},
			},
			relationsAsTarget: {
				with: {
					sourceTask: { columns: { id: true, shortId: true, title: true, status: true, visible: true } },
					createdBy: { columns: userSummaryColumns },
				},
			},
		},
	});
	if (!task) return null;
	return {
		...task,
		labels: task.labels.map((assignment) => assignment.label),
		assignees: task.assignees.map((assignment) => assignment.user),
		parent: task.parent ?? null,
		subtaskCount: task.subtasks?.length ?? 0,
		relations: normalizeTaskRelations(task.relationsAsSource, task.relationsAsTarget),
	};
}

/** The database, or an open transaction: lets a caller commit several of these writes together. */
type DbExecutor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Creates a new task in a project, automatically assigning
 * the next available shortId scoped to that project.
 *
 * @param orgId - The organization ID the task belongs to.
 * @param projectId - The project ID the task belongs to.
 * @param createdBy - The user ID who is creating (or null for anonymous).
 * @param data - The task properties (title, description, status, priority, category).
 * @returns The newly created task row.
 *
 * @example
 * ```ts
 * const task = await createTaskWithShortId(
 *   "org_1",
 *   "proj_123",
 *   user.id,
 *   {
 *     title: "Fix login bug",
 *     description: [],
 *     status: "todo",
 *     priority: "high"
 *     category:"",
 *   }
 * );
 * console.log(task.shortId); // 1, 2, 3, ...
 * ```
 */
export async function createTask(
	orgId: string,
	data: {
		title: string;
		description?: NodeJSON;
		status?: schema.taskType["status"];
		priority?: schema.taskType["priority"];
		category?: schema.taskType["category"];
		releaseId?: string | null;
		visible?: schema.taskType["visible"];
		parentId?: string | null;
	},
	createdBy?: string | null,
	executor: DbExecutor = db
) {
	// Get highest existing shortId for this project
	const [max] = (await executor
		.select({ max: sql<number>`MAX(${schema.task.shortId})` })
		.from(schema.task)
		.where(eq(schema.task.organizationId, orgId))) || [{ max: 0 }];

	const nextShortId = (max?.max ?? 0) + 1;

	// Insert the new task
	const [task] = await executor
		.insert(schema.task)
		.values({
			organizationId: orgId,
			shortId: nextShortId,
			title: data.title,
			description: data.description,
			status: data.status ?? "todo",
			priority: data.priority ?? "none",
			category: data.category || null,
			releaseId: data.releaseId ?? null,
			createdBy: createdBy, // nullable for ANONYMOUS
			visible: data.visible ?? "public",
			parentId: data.parentId ?? null,
		})
		.returning();
	return task;
}

/**
 * Logs a timeline event for a task.
 *
 * @param params - taskId, orgId, actorId, eventType, optional from/to values, comment
 */
export async function addLogEventTask(
	task_id: string,
	org_id: string,
	type: (typeof schema.timelineEventTypeEnum.enumValues)[number],
	fromValue?: unknown,
	toValue?: unknown,
	actorId?: string,
	content?: NodeJSON,
	executor: DbExecutor = db
) {
	const [event] = await executor
		.insert(taskTimeline)
		.values({
			taskId: task_id,
			organizationId: org_id,
			actorId: actorId ?? null,
			eventType: type,
			fromValue: fromValue ? JSON.stringify(fromValue) : null,
			toValue: toValue ? JSON.stringify(toValue) : null,
			content: content ?? null,
		})
		.returning({ id: taskTimeline.id });

	return event;
}

export async function createComment(
	org_id: string,
	task_id: string,
	content: NodeJSON,
	visibility: schema.taskCommentType["visibility"],
	createdBy?: string,
	source?: string,
	externalAuthorLogin?: string,
	externalAuthorUrl?: string,
	externalIssueNumber?: string,
	externalCommentId?: string,
	externalCommentUrl?: string,
	parentId?: string | null
) {
	const [newComment] = await db
		.insert(taskComment)
		.values({
			organizationId: org_id,
			taskId: task_id,
			content,
			visibility,
			createdBy,
			source: source ?? "sayr",
			externalAuthorLogin,
			externalAuthorUrl,
			externalIssueNumber,
			externalCommentId,
			externalCommentUrl,
			parentId: parentId ?? null,
		})
		.returning();

	// Note: We don't record the initial version in history.
	// History only tracks edits (the content BEFORE each edit).
	// The current content is always available from the comment itself.

	return newComment;
}

/**
 * Fetches paginated comments for a given task.
 *
 * Performs two queries:
 * 1. Retrieves paginated comments for the specified task
 *    (including basic creator info).
 * 2. Counts the total number of comments for pagination metadata.
 *
 * This does **not** fetch task metadata like title or ID.
 *
 * @param orgId - The organization ID the task belongs to.
 * @param projectId - The project ID the task belongs to.
 * @param taskId - The unique task ID.
 * @param options - Pagination settings (`offset`, `limit`).
 * @returns An object containing comments and total count, or `null` if no comments exist.
 *
 * @example
 * ```ts
 * import { getTaskComments } from "@/db/tasks";
 *
 * const result = await getTaskComments(
 *   "org_123",
 *   "proj_456",
 *   "task_789",
 *   { offset: 0, limit: 5 }
 * );
 *
 * if (result) {
 *   console.log(`Showing ${result.comments.length} of ${result.totalComments} comments`);
 *   result.comments.forEach(c => {
 *     console.log(`${c.createdBy.name}: ${c.content}`);
 *   });
 * } else {
 *   console.log("No comments found");
 * }
 * ```
 */
export async function getTaskComments(
	orgId: string,
	taskId: string,
	{ offset = 0, limit = 10 }: { offset?: number; limit?: number } = {}
) {
	// Step 1: Paginated TOP-LEVEL comments only (parentId IS NULL)
	const comments = await db.query.taskComment.findMany({
		where: (t) => and(eq(t.organizationId, orgId), eq(t.taskId, taskId), isNull(t.parentId)),
		with: {
			createdBy: { columns: userSummaryColumns },
		},
		orderBy: (c, { desc }) => [desc(c.createdAt)],
		limit,
		offset,
	});

	// Step 2: Count total top-level comments (for pagination UI)
	const totalCommentsResult = await db.query.taskComment.findMany({
		where: (c) => and(eq(c.organizationId, orgId), eq(c.taskId, taskId), isNull(c.parentId)),
		columns: { id: true },
	});
	const totalComments = totalCommentsResult.length;

	if (comments.length === 0) return null;

	// Step 3: Batch-fetch reply counts and latest reply authors for these comments
	const commentIds = comments.map((c) => c.id);
	const replyData = await getCommentReplyCountBatch(orgId, commentIds);

	const commentsWithReplies = comments.map((comment) => {
		const data = replyData.get(comment.id);
		return {
			...comment,
			parentId: comment.parentId ?? null,
			replyCount: data?.replyCount ?? 0,
			latestReplyAuthor: data?.latestReplyAuthor ?? null,
			replyAuthors: data?.replyAuthors ?? [],
		};
	});

	return { comments: commentsWithReplies, totalComments };
}

/**
 * Fetches paginated replies for a given parent comment.
 *
 * @param orgId - The organization ID.
 * @param commentId - The parent comment ID to fetch replies for.
 * @param options - Pagination settings (`offset`, `limit`).
 * @returns An object containing replies and total reply count, or `null` if no replies exist.
 */
export async function getCommentReplies(
	orgId: string,
	commentId: string,
	{ offset = 0, limit = 50 }: { offset?: number; limit?: number } = {}
) {
	const replies = await db.query.taskComment.findMany({
		where: (t) => and(eq(t.organizationId, orgId), eq(t.parentId, commentId)),
		with: {
			createdBy: { columns: userSummaryColumns },
		},
		orderBy: (c, { asc }) => [asc(c.createdAt)],
		limit,
		offset,
	});

	const totalRepliesResult = await db.query.taskComment.findMany({
		where: (c) => and(eq(c.organizationId, orgId), eq(c.parentId, commentId)),
		columns: { id: true },
	});
	const totalReplies = totalRepliesResult.length;

	if (replies.length === 0) return null;

	return { replies, totalReplies };
}

/**
 * Batch-fetches reply counts and latest reply author for multiple parent comment IDs.
 * Used by getTaskComments() to enrich top-level comments with thread metadata.
 *
 * @param orgId - The organization ID.
 * @param commentIds - Array of parent comment IDs.
 * @returns A Map of commentId -> { replyCount, latestReplyAuthor }.
 */
export async function getCommentReplyCountBatch(
	orgId: string,
	commentIds: string[]
): Promise<
	Map<string, { replyCount: number; latestReplyAuthor: schema.UserSummary | null; replyAuthors: schema.UserSummary[] }>
> {
	const result = new Map<
		string,
		{ replyCount: number; latestReplyAuthor: schema.UserSummary | null; replyAuthors: schema.UserSummary[] }
	>();

	if (commentIds.length === 0) return result;

	// Get reply counts per parent
	const replyCounts = await db
		.select({
			parentId: taskComment.parentId,
			replyCount: count(taskComment.id),
		})
		.from(taskComment)
		.where(and(eq(taskComment.organizationId, orgId), inArray(taskComment.parentId, commentIds)))
		.groupBy(taskComment.parentId);

	// For parents that have replies, get the latest reply and unique authors
	const parentIdsWithReplies = replyCounts
		.filter((r) => r.replyCount > 0 && r.parentId !== null)
		.map((r) => r.parentId as string);

	const latestReplies: Array<{
		parentId: string | null;
		createdBy: schema.UserSummary | null;
	}> = [];

	// Map of parentId -> unique reply authors (deduplicated, max 5)
	const replyAuthorsMap = new Map<string, schema.UserSummary[]>();

	if (parentIdsWithReplies.length > 0) {
		for (const parentId of parentIdsWithReplies) {
			// Fetch recent replies with authors to extract unique participants
			const replies = await db.query.taskComment.findMany({
				where: (t) => and(eq(t.organizationId, orgId), eq(t.parentId, parentId)),
				with: {
					createdBy: { columns: userSummaryColumns },
				},
				orderBy: (c, { desc }) => [desc(c.createdAt)],
			});

			if (replies.length > 0) {
				const latestReply = replies[0]!;
				latestReplies.push({
					parentId: latestReply.parentId,
					createdBy: latestReply.createdBy,
				});

				// Deduplicate authors by id, preserve most-recent-first order
				const seen = new Set<string>();
				const uniqueAuthors: schema.UserSummary[] = [];
				for (const reply of replies) {
					if (reply.createdBy && !seen.has(reply.createdBy.id)) {
						seen.add(reply.createdBy.id);
						uniqueAuthors.push(reply.createdBy);
						if (uniqueAuthors.length >= 5) break;
					}
				}
				replyAuthorsMap.set(parentId, uniqueAuthors);
			}
		}
	}

	// Build the result map
	for (const rc of replyCounts) {
		if (rc.parentId === null) continue;
		const latestReply = latestReplies.find((r) => r.parentId === rc.parentId);
		result.set(rc.parentId, {
			replyCount: rc.replyCount,
			latestReplyAuthor: latestReply?.createdBy ?? null,
			replyAuthors: replyAuthorsMap.get(rc.parentId) ?? [],
		});
	}

	return result;
}

export async function getTaskTimeline(orgId: string, taskId: string) {
	const timeline = await db.query.taskTimeline.findMany({
		where: (t) => and(eq(t.organizationId, orgId), eq(t.taskId, taskId)),
		with: {
			actor: { columns: userSummaryColumns },
		},
		orderBy: (c, { asc }) => [asc(c.createdAt)],
	});
	return timeline;
}

export async function getMergedTaskActivity(orgId: string, taskId: string, isPublic: boolean) {
	const commentConditions = [
		eq(schema.taskComment.organizationId, orgId),
		eq(schema.taskComment.taskId, taskId),
		isNull(schema.taskComment.parentId),
		...(isPublic ? [eq(schema.taskComment.visibility, "public")] : []),
	];
	// Fetch both datasets in parallel for efficiency
	const [timeline, comments] = await Promise.all([
		getTaskTimeline(orgId, taskId),
		await db.query.taskComment.findMany({
			where: () => and(...commentConditions),
			with: {
				createdBy: { columns: userSummaryColumns },
			},
			orderBy: (c, { desc }) => [desc(c.createdAt)],
		}),
	]);

	// Normalize data into a consistent format
	const normalizedTimeline = timeline.map((item) => ({
		id: item.id,
		createdAt: item.createdAt,
		actor: item.actor,
		eventType: item.eventType,
		fromValue: item.fromValue,
		toValue: item.toValue,
		content: item.content,
	}));

	const normalizedComments = comments.map((comment) => ({
		id: comment.id,
		createdAt: comment.createdAt,
		actor: comment.createdBy,
		eventType: "comment" as const,
		content: comment.content,
		visibility: comment.visibility,
	}));

	// Merge and sort chronologically (oldest → newest)
	const merged = [...normalizedTimeline, ...normalizedComments].sort((a, b) => {
		const timeA = a?.createdAt ? new Date(a.createdAt).getTime() : 0;
		const timeB = b?.createdAt ? new Date(b.createdAt).getTime() : 0;
		return timeA - timeB;
	});

	return merged;
}

/**
 * Retrieves all tasks assigned to a specific user across all organizations and projects.
 *
 * @param userId - The ID of the user to fetch tasks for.
 * @returns An array of tasks assigned to the user, each enriched with their associated labels, assignees, organization and project info.
 *
 * @example
 * ```ts
 * const myTasks = await getTasksByUserId("user_123");
 * myTasks.forEach(task => {
 *   console.log("Task:", task.title, "Project:", task.project?.name);
 * });
 * ```
 */
export async function getTasksByUserId(userId: string): Promise<schema.TaskWithLabels[]> {
	const tasks = await db.query.task.findMany({
		where: (t) =>
			// Assignment alone isn't access: a removed member can still have stale
			// assignee rows, so also require a current membership in the task's org.
			sql`EXISTS (
				SELECT 1 FROM task_assignee
				WHERE task_assignee.task_id = ${t.id}
				AND task_assignee.user_id = ${userId}
			) AND EXISTS (
				SELECT 1 FROM member
				WHERE member.organization_id = ${t.organizationId}
				AND member.user_id = ${userId}
			)`,
		with: {
			labels: {
				with: {
					label: true,
				},
			},
			createdBy: {
				columns: userSummaryColumns,
			},
			assignees: {
				with: {
					user: {
						columns: userSummaryColumns,
					},
				},
			},
			organization: {
				columns: {
					id: true,
					name: true,
					slug: true,
					logo: true,
					shortId: true,
				},
			},
			githubIssue: {},
			githubPullRequest: {},
		},
		orderBy: (t, { desc }) => [desc(t.createdAt)],
	});

	// 🧹 map join rows into clean labels and assignees arrays
	return tasks.map((task) => ({
		...task,
		labels: task.labels.map((assignment) => assignment.label),
		assignees: task.assignees.map((assignment) => assignment.user),
	})) as schema.TaskWithLabels[];
}

/**
 * Parses a search query that looks like a task identifier: a full key (`SAY-93`, `say93`, `SAY 93`),
 * or a bare / `#`-prefixed number (`93`, `#93`). Returns null for anything else, so callers fall
 * back to title-only matching.
 */
function parseTaskKeyQuery(query: string): { orgShortId: string | null; shortId: number } | null {
	const match = query.trim().match(/^#?(?:([a-z]{1,4})[-\s]?)?(\d{1,9})$/i);
	if (!match?.[2]) return null;
	return { orgShortId: match[1] ? match[1].toUpperCase() : null, shortId: Number.parseInt(match[2], 10) };
}

/**
 * Searches tasks across all organizations a user belongs to, by title or by task key
 * (`SAY-93` / `93` — see {@link parseTaskKeyQuery}). Returns a limited set of results for use in
 * the command palette, exact key matches first.
 *
 * @param userId - The ID of the user performing the search
 * @param query - The search query: part of a task title, or a task key / number
 * @param limit - Maximum number of results to return (default: 10)
 * @returns An array of matching tasks with org metadata
 */
export async function searchTasksForUser(
	userId: string,
	query: string,
	limit = 10
): Promise<
	{
		id: string;
		title: string | null;
		shortId: number | null;
		status: string;
		priority: string;
		organizationId: string;
		organizationName: string | null;
		organizationSlug: string | null;
		organizationShortId: string | null;
	}[]
> {
	if (!query || query.trim().length < 2) return [];

	const trimmed = query.trim();
	const titleMatch = sql`${schema.task.title} ILIKE ${`%${trimmed}%`}`;
	const key = parseTaskKeyQuery(trimmed);
	// Org short IDs are stored uppercase, but compare case-insensitively in case older rows aren't.
	const keyMatch = key?.orgShortId
		? and(sql`UPPER(${schema.organization.shortId}) = ${key.orgShortId}`, eq(schema.task.shortId, key.shortId))
		: undefined;
	const shortIdMatch = key ? eq(schema.task.shortId, key.shortId) : undefined;

	const results = await db
		.select({
			id: schema.task.id,
			title: schema.task.title,
			shortId: schema.task.shortId,
			status: schema.task.status,
			priority: schema.task.priority,
			organizationId: schema.task.organizationId,
			organizationName: schema.organization.name,
			organizationSlug: schema.organization.slug,
			organizationShortId: schema.organization.shortId,
		})
		.from(schema.task)
		.innerJoin(
			schema.member,
			and(eq(schema.member.organizationId, schema.task.organizationId), eq(schema.member.userId, userId))
		)
		.innerJoin(schema.organization, eq(schema.organization.id, schema.task.organizationId))
		// A full key matches that exact task; a bare number matches that task number in every org.
		.where(keyMatch ? or(titleMatch, keyMatch) : shortIdMatch ? or(titleMatch, shortIdMatch) : titleMatch)
		.orderBy(
			...(keyMatch ? [sql`CASE WHEN ${keyMatch} THEN 0 ELSE 1 END`] : []),
			...(shortIdMatch ? [sql`CASE WHEN ${shortIdMatch} THEN 0 ELSE 1 END`] : []),
			sql`CASE WHEN LOWER(${schema.task.title}) LIKE ${`${trimmed.toLowerCase()}%`} THEN 0 ELSE 1 END`,
			sql`${schema.task.updatedAt} DESC`
		)
		.limit(limit);

	return results;
}

/**
 * Org-scoped task search for pickers (parent, subtask, relation targets).
 * When no query is provided, returns recent tasks. When a query is provided,
 * does an ILIKE search on task title with prefix-match priority.
 *
 * Returns minimal fields needed for picker display.
 */
export async function searchTasksByOrganization(
	orgId: string,
	query?: string,
	limit = 20,
	offset = 0
): Promise<
	{
		id: string;
		title: string | null;
		shortId: number | null;
		status: string;
		priority: string;
		parentId: string | null;
		releaseId: string | null;
		subtaskCount: number | null;
		organizationId: string;
		category: string | null;
	}[]
> {
	const clampedLimit = Math.min(Math.max(limit, 1), 50);

	const conditions = [eq(schema.task.organizationId, orgId)];

	if (query && query.trim().length >= 2) {
		const trimmed = query.trim();

		// Support "123", "#123" and full keys like "SAY-123" to search by shortId. The search is
		// already scoped to one org, so a key's prefix is ignored.
		const key = parseTaskKeyQuery(trimmed);
		if (key) {
			const shortIdDigits = String(key.shortId);
			conditions.push(
				or(
					sql`${schema.task.title} ILIKE ${`%${trimmed}%`}`,
					sql`CAST(${schema.task.shortId} AS TEXT) LIKE ${`${shortIdDigits}%`}`
				)!
			);
		} else {
			const searchPattern = `%${trimmed}%`;
			conditions.push(sql`${schema.task.title} ILIKE ${searchPattern}`);
		}
	} else if (query && query.trim().length >= 1) {
		// Allow single-character "#" prefix queries like "#1"
		const trimmed = query.trim();
		const shortIdMatch = trimmed.match(/^#(\d+)$/);
		if (shortIdMatch) {
			const shortIdDigits = shortIdMatch[1];
			conditions.push(sql`CAST(${schema.task.shortId} AS TEXT) LIKE ${`${shortIdDigits}%`}`);
		}
	}

	const trimmedQuery = query?.trim() || "";
	const queryKey = trimmedQuery ? parseTaskKeyQuery(trimmedQuery) : null;
	const isShortIdQuery = queryKey !== null;

	const results = await db
		.select({
			id: schema.task.id,
			title: schema.task.title,
			shortId: schema.task.shortId,
			status: schema.task.status,
			priority: schema.task.priority,
			parentId: schema.task.parentId,
			releaseId: schema.task.releaseId,
			subtaskCount: sql<number>`(SELECT COUNT(*) FROM task AS child WHERE child.parent_id = ${schema.task.id})`.as(
				"subtask_count"
			),
			organizationId: schema.task.organizationId,
			category: schema.task.category,
		})
		.from(schema.task)
		.where(and(...conditions))
		.orderBy(
			sql`CASE WHEN ${schema.task.status} IN ('done', 'canceled') THEN 1 ELSE 0 END`,
			sql`CASE WHEN ${schema.task.releaseId} IS NOT NULL THEN 1 ELSE 0 END`,
			...(isShortIdQuery
				? [
						sql`CASE WHEN ${schema.task.shortId} = ${queryKey?.shortId ?? -1} THEN 0 ELSE 1 END`,
						asc(schema.task.shortId),
					]
				: trimmedQuery.length >= 2
					? [sql`CASE WHEN LOWER(${schema.task.title}) LIKE ${`${trimmedQuery.toLowerCase()}%`} THEN 0 ELSE 1 END`]
					: []),
			desc(schema.task.updatedAt)
		)
		.limit(clampedLimit)
		.offset(offset);

	return results;
}

export async function createOrToggleCommentReaction(
	orgId: string,
	taskId: string,
	commentId: string,
	emoji: string,
	userId: string
) {
	if (!orgId || !taskId || !commentId || !userId) {
		throw new Error(`Missing params: orgId=${orgId}, taskId=${taskId}, commentId=${commentId}, userId=${userId}`);
	}
	// Check if the reaction already exists
	const existing = await db
		.select()
		.from(schema.taskCommentReaction)
		.where(
			and(
				eq(schema.taskCommentReaction.organizationId, orgId),
				eq(schema.taskCommentReaction.taskId, taskId),
				eq(schema.taskCommentReaction.commentId, commentId),
				eq(schema.taskCommentReaction.userId, userId),
				eq(schema.taskCommentReaction.emoji, emoji)
			)
		);

	if (existing.length) {
		// Remove reaction if already exists (toggle off)
		await db
			.delete(schema.taskCommentReaction)
			.where(
				and(
					eq(schema.taskCommentReaction.organizationId, orgId),
					eq(schema.taskCommentReaction.taskId, taskId),
					eq(schema.taskCommentReaction.commentId, commentId),
					eq(schema.taskCommentReaction.userId, userId),
					eq(schema.taskCommentReaction.emoji, emoji)
				)
			);

		return { added: false };
	}

	// Otherwise, insert new reaction
	await db
		.insert(schema.taskCommentReaction)
		.values({
			commentId,
			userId,
			emoji,
			createdAt: new Date(),
			taskId,
			organizationId: orgId,
		})
		.returning({ id: schema.taskCommentReaction.id });

	return { added: true };
}

/**
 * Get all reactions for a comment including
 * which users reacted with which emoji.
 */
export async function getCommentReactionsWithUsers(organizationId: string, taskId: string, commentId: string) {
	// Fetch raw rows: one row per (emoji, user)
	const rows = await db
		.select({
			emoji: schema.taskCommentReaction.emoji,
			userId: schema.taskCommentReaction.userId,
		})
		.from(schema.taskCommentReaction)
		.where(
			and(
				eq(schema.taskCommentReaction.organizationId, organizationId),
				eq(schema.taskCommentReaction.taskId, taskId),
				eq(schema.taskCommentReaction.commentId, commentId)
			)
		);

	// Transform into { emoji: { count, users: [] } }
	const summary: Record<string, { count: number; users: string[] }> = {};

	for (const row of rows) {
		if (!summary[row.emoji]) {
			summary[row.emoji] = { count: 0, users: [] };
		}
		const reactionData = summary[row.emoji];
		if (reactionData) {
			reactionData.count += 1;
			reactionData.users.push(row.userId);
		}
	}

	const total = rows.length;

	return {
		commentId,
		total,
		reactions: summary,
	};
}

export async function createOrToggleTaskVote({
	orgId,
	taskId,
	userId,
	anonHash,
}: {
	orgId: string;
	taskId: string;
	userId: string | null;
	anonHash: string | null;
}) {
	return db.transaction(async (tx) => {
		const existing = await tx.query.taskVote.findFirst({
			where: and(
				eq(schema.taskVote.taskId, taskId),
				or(userId ? eq(schema.taskVote.userId, userId) : undefined, eq(schema.taskVote.anonHash, anonHash || ""))
			),
		});

		if (existing) {
			// REMOVE vote
			await tx.delete(schema.taskVote).where(eq(schema.taskVote.id, existing.id));

			await tx
				.update(schema.task)
				.set({
					voteCount: sql`${schema.task.voteCount} - 1`,
				})
				.where(eq(schema.task.id, taskId));

			return { added: false };
		}

		// ADD vote
		await tx.insert(schema.taskVote).values({
			taskId,
			organizationId: orgId,
			userId,
			anonHash,
		});

		await tx
			.update(schema.task)
			.set({
				voteCount: sql`${schema.task.voteCount} + 1`,
			})
			.where(eq(schema.task.id, taskId));

		return { added: true };
	});
}

/* -------------------------------------------------------------------------- */
/*                           Subtask Functions                                */
/* -------------------------------------------------------------------------- */

/**
 * Sets a parent task for a given task, making it a subtask.
 * Enforces single-level nesting: the target parent must not itself be a subtask.
 *
 * @param orgId - The organization ID.
 * @param taskId - The task to make a subtask.
 * @param parentId - The task to set as parent.
 * @returns The updated task row, or throws on validation failure.
 */
export async function setTaskParent(orgId: string, taskId: string, parentId: string): Promise<schema.taskType> {
	if (taskId === parentId) {
		throw new Error("A task cannot be its own parent");
	}

	// Validate parent exists in the same org and is not itself a subtask
	const parentTask = await db.query.task.findFirst({
		where: (t) => and(eq(t.organizationId, orgId), eq(t.id, parentId)),
		columns: { id: true, parentId: true },
	});

	if (!parentTask) {
		throw new Error("Parent task not found");
	}

	if (parentTask.parentId !== null) {
		throw new Error("Cannot nest subtasks more than one level deep");
	}

	// Ensure the task being moved doesn't have its own subtasks
	const existingSubtasks = await db.query.task.findFirst({
		where: (t) => and(eq(t.organizationId, orgId), eq(t.parentId, taskId)),
		columns: { id: true },
	});

	if (existingSubtasks) {
		throw new Error("Cannot make a task with subtasks into a subtask");
	}

	const [updated] = await db
		.update(schema.task)
		.set({ parentId, updatedAt: new Date() })
		.where(and(eq(schema.task.organizationId, orgId), eq(schema.task.id, taskId)))
		.returning();

	if (!updated) {
		throw new Error("Task not found");
	}

	return updated;
}

/**
 * Removes the parent from a task, promoting it back to a top-level task.
 *
 * @param orgId - The organization ID.
 * @param taskId - The subtask to promote.
 * @returns The updated task row.
 */
export async function removeTaskParent(orgId: string, taskId: string): Promise<schema.taskType> {
	const [updated] = await db
		.update(schema.task)
		.set({ parentId: null, updatedAt: new Date() })
		.where(and(eq(schema.task.organizationId, orgId), eq(schema.task.id, taskId)))
		.returning();

	if (!updated) {
		throw new Error("Task not found");
	}

	return updated;
}

/**
 * Fetches all subtasks for a given parent task, enriched with labels and assignees.
 *
 * @param orgId - The organization ID.
 * @param parentId - The parent task ID.
 * @returns An array of subtask summaries.
 */
export async function getSubtasks(orgId: string, parentId: string): Promise<schema.SubtaskSummary[]> {
	const subtasks = await db.query.task.findMany({
		where: (t) => and(eq(t.organizationId, orgId), eq(t.parentId, parentId)),
		with: {
			assignees: {
				with: { user: { columns: userSummaryColumns } },
			},
		},
		orderBy: (t, { asc }) => [asc(t.createdAt)],
	});

	return subtasks.map((t) => ({
		id: t.id,
		shortId: t.shortId,
		title: t.title,
		status: t.status,
		priority: t.priority,
		assignees: t.assignees.map((a) => a.user),
	}));
}

/* -------------------------------------------------------------------------- */
/*                        Task Relation Functions                             */
/* -------------------------------------------------------------------------- */

/**
 * Creates a relation between two tasks.
 * Prevents self-relations and duplicate relations.
 *
 * @param orgId - The organization ID.
 * @param sourceTaskId - The source task ID.
 * @param targetTaskId - The target task ID.
 * @param type - The relation type: "related", "blocking", or "duplicate".
 * @param createdBy - The user creating the relation (optional).
 * @returns The newly created task relation row.
 */
export async function createTaskRelation(
	orgId: string,
	sourceTaskId: string,
	targetTaskId: string,
	type: schema.taskRelationType["type"],
	createdBy?: string | null
): Promise<schema.taskRelationType> {
	if (sourceTaskId === targetTaskId) {
		throw new Error("A task cannot be related to itself");
	}

	// Both tasks must belong to this organization — never link across tenants.
	const ownedTasks = await db.query.task.findMany({
		where: (t) => and(eq(t.organizationId, orgId), inArray(t.id, [sourceTaskId, targetTaskId])),
		columns: { id: true },
	});
	if (ownedTasks.length !== 2) {
		throw new Error("Task not found");
	}

	// For "related" type, also check the reverse direction to prevent duplicates
	if (type === "related") {
		const existingReverse = await db.query.taskRelation.findFirst({
			where: (r) =>
				and(
					eq(r.organizationId, orgId),
					eq(r.sourceTaskId, targetTaskId),
					eq(r.targetTaskId, sourceTaskId),
					eq(r.type, "related")
				),
		});

		if (existingReverse) {
			throw new Error("This relation already exists");
		}
	}

	const [relation] = await db
		.insert(taskRelation)
		.values({
			organizationId: orgId,
			sourceTaskId,
			targetTaskId,
			type,
			createdBy: createdBy ?? null,
		})
		.returning();

	if (!relation) {
		throw new Error("Failed to create task relation");
	}

	return relation;
}

/**
 * Removes a task relation by its ID.
 *
 * @param orgId - The organization ID.
 * @param relationId - The relation ID to remove.
 */
export async function removeTaskRelation(orgId: string, relationId: string): Promise<void> {
	const result = await db
		.delete(taskRelation)
		.where(and(eq(taskRelation.organizationId, orgId), eq(taskRelation.id, relationId)))
		.returning({ id: taskRelation.id });

	if (result.length === 0) {
		throw new Error("Task relation not found");
	}
}

/**
 * Fetches all relations for a given task, querying both directions.
 * Returns normalized results with a computed `direction` field so the UI
 * knows whether to display "Blocking" vs "Blocked by", etc.
 *
 * @param orgId - The organization ID.
 * @param taskId - The task to fetch relations for.
 * @returns An array of task relations with target task summaries.
 */
export async function getTaskRelations(orgId: string, taskId: string): Promise<schema.TaskRelationWithTarget[]> {
	// Fetch relations where this task is the source
	const asSource = await db.query.taskRelation.findMany({
		where: (r) => and(eq(r.organizationId, orgId), eq(r.sourceTaskId, taskId)),
		with: {
			targetTask: {
				columns: { id: true, shortId: true, title: true, status: true },
			},
			createdBy: { columns: userSummaryColumns },
		},
	});

	// Fetch relations where this task is the target
	const asTarget = await db.query.taskRelation.findMany({
		where: (r) => and(eq(r.organizationId, orgId), eq(r.targetTaskId, taskId)),
		with: {
			sourceTask: {
				columns: { id: true, shortId: true, title: true, status: true },
			},
			createdBy: { columns: userSummaryColumns },
		},
	});

	const results: schema.TaskRelationWithTarget[] = [
		...asSource.map((r) => ({
			id: r.id,
			type: r.type,
			direction: "source" as const,
			task: r.targetTask,
			createdBy: r.createdBy,
		})),
		...asTarget.map((r) => ({
			id: r.id,
			type: r.type,
			direction: "target" as const,
			task: r.sourceTask,
			createdBy: r.createdBy,
		})),
	];

	return results;
}

// ---------------------------------------------------------------------------
// AI summary cache metadata
// ---------------------------------------------------------------------------

/**
 * Fetches only the AI summary cache columns for a task.
 * Lightweight alternative to getTaskById — used by the summary status endpoint
 * to check staleness without loading the full task graph.
 */
export async function getTaskSummaryMeta(orgId: string, taskId: string) {
	return db.query.task.findFirst({
		where: (t) => and(eq(t.organizationId, orgId), eq(t.id, taskId)),
		columns: {
			aiSummaryHash: true,
			aiSummaryGeneratedAt: true,
		},
	});
}

/**
 * Persists the hash and generation timestamp after a successful Mistral stream.
 * Does NOT update `updatedAt` — this is internal cache bookkeeping, not a
 * user-visible task edit, so it must not invalidate the cache it is recording.
 */
export async function updateTaskAiSummaryMeta(
	orgId: string,
	taskId: string,
	hash: string,
	generatedAt: Date
): Promise<void> {
	await db
		.update(schema.task)
		.set({ aiSummaryHash: hash, aiSummaryGeneratedAt: generatedAt })
		.where(and(eq(schema.task.organizationId, orgId), eq(schema.task.id, taskId)));
}

// ---------------------------------------------------------------------------
// Semantic search (task.embedding, pgvector)
// ---------------------------------------------------------------------------

/**
 * Persists a task's embedding vector — called by the `embed_task` background
 * job (apps/worker/main/embed-task.ts) after generating it via @repo/ai's
 * embedText(). Does NOT update `updatedAt` — same reasoning as
 * updateTaskAiSummaryMeta, this is internal derived data, not a user edit.
 */
export async function updateTaskEmbedding(orgId: string, taskId: string, embedding: number[]): Promise<void> {
	await db
		.update(schema.task)
		.set({ embedding })
		.where(and(eq(schema.task.organizationId, orgId), eq(schema.task.id, taskId)));
}

/** The recommendation kinds that read `task.embedding` (see the recommendations route in apps/backend). */
const EMBEDDING_FEATURE_IDS = ["recommend-relations", "recommend-labels", "recommend-category"];

/**
 * Whether an org's task text may be sent to the embedding provider. Embeddings
 * only feed AI recommendations, so this applies the same checks as the AI route
 * gate (apps/backend/lib/ai/gate.ts): the plan includes AI, the org hasn't
 * switched AI off and isn't rate limited, and a feature that uses them is on.
 */
export function canEmbedTasks(org: Pick<schema.organizationType, "plan" | "settings">): boolean {
	if (!isAiAllowedForOrg(org.plan)) return false;
	const { aiDisabled, aiRateLimited } = resolveOrgAiStatus(org.settings);
	if (aiDisabled || aiRateLimited) return false;
	return (
		isAiFeatureEnabled(org.settings, "recommendations") &&
		EMBEDDING_FEATURE_IDS.some((id) => isAiFeatureEnabled(org.settings, id))
	);
}

/**
 * `canEmbedTasks` for an org id. Checked at the `embed_task` enqueue sites and
 * again in the worker. Edition gating (`semanticSearchEnabled`) is separate.
 */
export async function isTaskEmbeddingAllowedForOrg(orgId: string): Promise<boolean> {
	const org = await db.query.organization.findFirst({
		where: (o) => eq(o.id, orgId),
		columns: { plan: true, settings: true },
	});
	return org ? canEmbedTasks(org) : false;
}

export interface SimilarTask {
	id: string;
	title: string | null;
	shortId: number | null;
	status: string;
	similarity: number;
}

/** How far above the org's average similarity a task must score to count as similar (standard deviations). */
const SIMILARITY_MIN_DEVIATIONS = 2;
/** Below this many tasks the average says too little, so the cutoff is skipped. */
const SIMILARITY_MIN_SAMPLE = 10;

/**
 * Finds the org's tasks most semantically similar to a given embedding
 * vector, via pgvector's cosine-distance operator (`<=>`). Returns tasks
 * with no embedding yet excluded (nothing to compare). `similarity` is
 * `1 - cosine_distance`, so 1.0 = identical, 0.0 = unrelated.
 *
 * Only tasks that stand out from the rest of the org are returned. Nearest
 * neighbors alone always fills `limit`, however unrelated they are, and a
 * fixed cutoff doesn't work because scores bunch together differently per
 * model and per org. So the result is often short, or empty.
 *
 * Used by the Recommendations feature (apps/backend/routes/api/internal/v1/ai/recommendations.ts)
 * to shortlist relation (duplicate/blocking/related) candidates — replaces
 * the earlier local word-overlap prefilter with genuine semantic nearest
 * neighbors across all of the org's tasks, not just a recent-tasks window.
 */
export async function findSimilarTasks(
	orgId: string,
	embedding: number[],
	options: { excludeTaskId?: string; limit?: number } = {}
): Promise<SimilarTask[]> {
	const limit = Math.min(Math.max(options.limit ?? 12, 1), 50);
	const vectorLiteral = `[${embedding.join(",")}]`;

	const conditions = [eq(schema.task.organizationId, orgId), sql`${schema.task.embedding} IS NOT NULL`];
	if (options.excludeTaskId) {
		conditions.push(sql`${schema.task.id} != ${options.excludeTaskId}`);
	}

	const similarity = sql<number>`1 - (${schema.task.embedding} <=> ${vectorLiteral}::vector)`;
	// The window functions cover every matching task, not just the ones within `limit`.
	const rows = await db
		.select({
			id: schema.task.id,
			title: schema.task.title,
			shortId: schema.task.shortId,
			status: schema.task.status,
			similarity,
			average: sql<number>`avg(${similarity}) over ()`,
			deviation: sql<number | null>`stddev_samp(${similarity}) over ()`,
			total: sql<number>`(count(*) over ())::int`,
		})
		.from(schema.task)
		.where(and(...conditions))
		.orderBy(sql`${schema.task.embedding} <=> ${vectorLiteral}::vector`)
		.limit(limit);

	return rows
		.filter(
			(r) =>
				r.total < SIMILARITY_MIN_SAMPLE ||
				r.similarity >= r.average + SIMILARITY_MIN_DEVIATIONS * (r.deviation ?? 0)
		)
		.map(({ average: _average, deviation: _deviation, total: _total, ...similar }) => similar);
}

/** What the Recommendations feature needs to know about each similar task. */
export interface SimilarTaskDetails {
	labelIds: string[];
	categoryId: string | null;
	status: string;
	description: schema.taskType["description"];
}

/** Batch-fetches the label ids, category, status and description of a set of tasks. */
export async function getSimilarTaskDetails(
	orgId: string,
	taskIds: string[]
): Promise<Map<string, SimilarTaskDetails>> {
	const map = new Map<string, SimilarTaskDetails>();
	if (taskIds.length === 0) return map;

	const tasks = await db.query.task.findMany({
		where: (t) => and(eq(t.organizationId, orgId), inArray(t.id, taskIds)),
		columns: { id: true, category: true, status: true, description: true },
		with: { labels: { with: { label: { columns: { id: true } } } } },
	});

	for (const t of tasks) {
		map.set(t.id, {
			labelIds: t.labels.map((assignment) => assignment.label.id),
			categoryId: t.category ?? null,
			status: t.status,
			description: t.description,
		});
	}
	return map;
}

import type { McpServer } from "@modelcontextprotocol/server";
import { db, getTaskById, schema } from "@repo/database";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { resolveReleaseId, resolveTaskId } from "../../../lib/apiRefs";
import { assertMcpAccess } from "../../../lib/mcp/auth";
import { createTaskService, InvalidTaskReferenceError } from "../../../lib/tasks/createTask";
import { updateTaskService } from "../../../lib/tasks/updateTask";
import {
	TaskNotFoundError as AssigneesTaskNotFoundError,
	NonMemberAssigneeError,
	updateTaskAssigneesService,
} from "../../../lib/tasks/updateTaskAssignees";
import {
	TaskNotFoundError as LabelsTaskNotFoundError,
	updateTaskLabelsService,
} from "../../../lib/tasks/updateTaskLabels";
import { TASK_PRIORITIES, TASK_STATUSES, TASK_VISIBILITIES } from "../../../lib/tasks/visibility";
import { prosekitJSONToMarkdown } from "../../../prosekit/markdown";
import { markdownToProsekitJSON } from "../../../prosekit/parser";
import { resolveMarkdownMentions } from "../../../prosekit/resolveMarkdownMentions";
import { baseTaskWhere } from "../../api/internal/v1/task";
import { MARKDOWN_MENTIONS_HINT, type McpUserClaims, resolveAndRateLimitOrg, toolError, toolJson } from "../context";

const taskSummary = (task: NonNullable<Awaited<ReturnType<typeof getTaskById>>>) => ({
	id: task.id,
	shortId: task.shortId,
	title: task.title,
	status: task.status,
	priority: task.priority,
	visible: task.visible,
	category: task.category,
	releaseId: task.releaseId,
	labels: task.labels.map((l) => l.name),
	assignees: task.assignees.map((a) => ({ id: a.id, name: a.name })),
	createdAt: task.createdAt,
	updatedAt: task.updatedAt,
});

export function registerTaskTools(server: McpServer, claims: McpUserClaims | null) {
	server.registerTool(
		"list_tasks",
		{
			title: "List tasks",
			description:
				"List tasks in an organization the user is a member of, one page at a time. Always includes public and private tasks, never degrades to a public-only view. pagination.hasMore says whether there is another page.",
			inputSchema: z.object({
				org: z.string().describe('Organization slug (e.g. "platform") or id.'),
				query: z.string().optional().describe("Search query."),
				includeClosed: z.boolean().optional().describe("Include done/canceled tasks. Default false."),
				category: z
					.string()
					.trim()
					.min(1)
					.optional()
					.describe("Only tasks in this category (id from list_categories)."),
				releaseId: z
					.string()
					.trim()
					.min(1)
					.optional()
					.describe('Only tasks in this release: its slug (e.g. "v1.2.0") or id.'),
				sort: z
					.enum(["newest", "mostPopular"])
					.optional()
					.describe("newest (default), or mostPopular: most votes first."),
				page: z.number().int().min(1).max(1_000_000).optional().describe("Default 1."),
				limit: z.number().int().min(1).max(30).optional().describe("Tasks per page, up to 30. Default 30."),
			}),
		},
		async ({ org, query, includeClosed, category, releaseId: releaseRef, sort, page = 1, limit = 30 }) => {
			if (!claims) return toolError("Unauthorized.");

			const resolved = await resolveAndRateLimitOrg(claims.userId, org);
			if ("error" in resolved) return toolError(resolved.error);
			const { orgId } = resolved;

			const allowed = await assertMcpAccess(claims.userId, orgId, claims.scopes, "tasks.read");
			if (!allowed) {
				return toolError(
					"You don't have permission to read tasks here — the token is missing the tasks.read scope, or your role in this organization doesn't allow it."
				);
			}

			let releaseId: string | null = null;
			if (releaseRef) {
				releaseId = await resolveReleaseId(orgId, releaseRef);
				if (!releaseId) return toolError(`No release found for "${releaseRef}" in this organization.`);
			}

			const where = and(
				baseTaskWhere(orgId, category, query, includeClosed ?? false, false),
				releaseId ? eq(schema.task.releaseId, releaseId) : undefined
			);
			const [counted] = await db.select({ count: sql<number>`count(*)` }).from(schema.task).where(where);
			const totalItems = Number(counted?.count ?? 0);
			const totalPages = Math.max(Math.ceil(totalItems / limit), 1);

			const rows = await db.query.task.findMany({
				where,
				columns: { embedding: false },
				orderBy: (t, { desc }) =>
					sort === "mostPopular"
						? [desc(t.voteCount), desc(t.createdAt), desc(t.id)]
						: [desc(t.createdAt), desc(t.id)],
				limit,
				offset: (page - 1) * limit,
				with: {
					labels: { with: { label: true } },
					assignees: { with: { user: { columns: { id: true, name: true, image: true } } } },
				},
			});

			return toolJson({
				tasks: rows.map((task) => ({
					id: task.id,
					shortId: task.shortId,
					title: task.title,
					status: task.status,
					priority: task.priority,
					visible: task.visible,
					category: task.category,
					releaseId: task.releaseId,
					labels: task.labels.map((l) => l.label.name),
					assignees: task.assignees.map((a) => a.user.name),
					createdAt: task.createdAt,
				})),
				pagination: { page, limit, totalPages, totalItems, hasMore: page < totalPages },
			});
		}
	);

	server.registerTool(
		"get_task",
		{
			title: "Get task",
			description:
				"Get a single task's full details, including its description (as Markdown), labels, assignees, and release.",
			inputSchema: z.object({
				org: z.string().describe('Organization slug (e.g. "platform") or id.'),
				task: z.string().describe('Task short id (the number in SAY-123, e.g. "123") or task id.'),
			}),
		},
		async ({ org, task: taskRef }) => {
			if (!claims) return toolError("Unauthorized.");

			const resolved = await resolveAndRateLimitOrg(claims.userId, org);
			if ("error" in resolved) return toolError(resolved.error);
			const { orgId } = resolved;

			const allowed = await assertMcpAccess(claims.userId, orgId, claims.scopes, "tasks.read");
			if (!allowed) {
				return toolError(
					"You don't have permission to read tasks here — the token is missing the tasks.read scope, or your role in this organization doesn't allow it."
				);
			}

			const taskId = await resolveTaskId(orgId, taskRef);
			if (!taskId) return toolError(`No task found for "${taskRef}" in this organization.`);

			const task = await getTaskById(orgId, taskId);
			if (!task) return toolError(`No task found for "${taskRef}" in this organization.`);

			// The full description only here — list_tasks and the mutation tools keep the
			// slimmer taskSummary so their responses stay small.
			return toolJson({
				...taskSummary(task),
				description: task.description ? prosekitJSONToMarkdown(task.description) : null,
			});
		}
	);

	server.registerTool(
		"create_task",
		{
			title: "Create task",
			description:
				'Create a new task in an organization the user is a member of. Tasks are private unless visible is "public": only make one public when the user asks for that. labelIds also needs the content.manageLabels scope, and assigneeIds needs tasks.assign.',
			inputSchema: z.object({
				org: z.string().describe('Organization slug (e.g. "platform") or id.'),
				title: z.string().min(1),
				description: z.string().optional().describe(`Markdown description. ${MARKDOWN_MENTIONS_HINT}`),
				status: z.enum(TASK_STATUSES).optional(),
				priority: z.enum(TASK_PRIORITIES).optional(),
				visible: z
					.enum(TASK_VISIBILITIES)
					.optional()
					.describe(
						"private (default): organization members only. public: anyone can see it on the organization's public page, and it opens a GitHub issue if a repository is linked. Always private while the public page is turned off."
					),
				category: z.string().trim().min(1).optional().describe("A category id (see list_categories)."),
				releaseId: z
					.string()
					.trim()
					.min(1)
					.optional()
					.describe('A release slug (e.g. "v1.2.0") or id to create the task in.'),
				parent: z
					.string()
					.trim()
					.min(1)
					.optional()
					.describe('Creates a subtask of this task: its short id (the number in SAY-123, e.g. "123") or id.'),
				labelIds: z.array(z.string()).optional().describe("Label ids (see list_labels)."),
				assigneeIds: z.array(z.string()).optional().describe("User ids of members to assign (see list_members)."),
			}),
		},
		async ({
			org,
			title,
			description,
			status,
			priority,
			visible,
			category,
			releaseId: releaseRef,
			parent,
			labelIds = [],
			assigneeIds = [],
		}) => {
			if (!claims) return toolError("Unauthorized.");

			const resolved = await resolveAndRateLimitOrg(claims.userId, org);
			if ("error" in resolved) return toolError(resolved.error);
			const { orgId } = resolved;

			const allowed = await assertMcpAccess(claims.userId, orgId, claims.scopes, "tasks.create");
			if (!allowed) {
				return toolError(
					"You don't have permission to create tasks here — the token is missing the tasks.create scope, or your role in this organization doesn't allow it."
				);
			}
			if (
				labelIds.length > 0 &&
				!(await assertMcpAccess(claims.userId, orgId, claims.scopes, "content.manageLabels"))
			) {
				return toolError(
					"You don't have permission to set labels here — the token is missing the content.manageLabels scope, or your role in this organization doesn't allow it. Leave out labelIds to create the task without labels."
				);
			}
			if (assigneeIds.length > 0 && !(await assertMcpAccess(claims.userId, orgId, claims.scopes, "tasks.assign"))) {
				return toolError(
					"You don't have permission to assign tasks here — the token is missing the tasks.assign scope, or your role in this organization doesn't allow it. Leave out assigneeIds to create the task unassigned."
				);
			}

			let releaseId: string | null = null;
			if (releaseRef) {
				releaseId = await resolveReleaseId(orgId, releaseRef);
				if (!releaseId) return toolError(`No release found for "${releaseRef}" in this organization.`);
			}
			let parentId: string | null = null;
			if (parent) {
				parentId = await resolveTaskId(orgId, parent);
				if (!parentId) return toolError(`No task found for "${parent}" in this organization.`);
			}

			const descriptionProsekit = description
				? await resolveMarkdownMentions(markdownToProsekitJSON(description), orgId)
				: undefined;

			try {
				const created = await createTaskService({
					orgId,
					actorUserId: claims.userId,
					input: {
						title,
						description: descriptionProsekit,
						status,
						priority,
						category,
						releaseId,
						parentId,
						visible,
						labelIds,
						assigneeIds,
					},
				});
				if (!created) return toolError("Failed to create task.");

				const { task } = created;
				return toolJson({ id: task.id, shortId: task.shortId, title: task.title, visible: task.visible });
			} catch (err) {
				if (err instanceof InvalidTaskReferenceError) return toolError(err.message);
				throw err;
			}
		}
	);

	server.registerTool(
		"update_task",
		{
			title: "Update task",
			description:
				"Update one or more fields of a task. Changing status needs the changeStatus scope, priority needs changePriority, and title/description/category/releaseId/visible need editAny — all in addition to the base tasks.read scope. category is a category id (see list_categories); releaseId is a release slug or id, or null to remove the task from its release.",
			inputSchema: z.object({
				org: z.string().describe('Organization slug (e.g. "platform") or id.'),
				task: z.string().describe('Task short id (the number in SAY-123, e.g. "123") or task id.'),
				title: z.string().optional(),
				description: z.string().optional().describe(`Markdown description. ${MARKDOWN_MENTIONS_HINT}`),
				status: z.enum(["backlog", "todo", "in-progress", "done", "canceled"]).optional(),
				priority: z.enum(["none", "low", "medium", "high", "urgent"]).optional(),
				category: z.string().nullable().optional().describe("A category id, or null to clear it."),
				releaseId: z
					.string()
					.nullable()
					.optional()
					.describe('A release slug (e.g. "v1.2.0") or id, or null to remove it from its release.'),
				visible: z.enum(["public", "private"]).optional(),
			}),
		},
		async ({ org, task: taskRef, description, ...rest }) => {
			if (!claims) return toolError("Unauthorized.");

			const resolved = await resolveAndRateLimitOrg(claims.userId, org);
			if ("error" in resolved) return toolError(resolved.error);
			const { orgId } = resolved;

			const canTouchTask = await assertMcpAccess(claims.userId, orgId, claims.scopes, "tasks.read");
			if (!canTouchTask) {
				return toolError(
					"You don't have permission to update tasks here — the token is missing the tasks.read scope, or your role in this organization doesn't allow it."
				);
			}

			const taskId = await resolveTaskId(orgId, taskRef);
			if (!taskId) return toolError(`No task found for "${taskRef}" in this organization.`);

			const existingTask = await db.query.task.findFirst({
				where: (t) => and(eq(t.id, taskId), eq(t.organizationId, orgId)),
				with: { githubIssue: {} },
			});
			if (!existingTask) return toolError(`No task found for "${taskRef}" in this organization.`);

			if (rest.status !== undefined) {
				const canChangeStatus = await assertMcpAccess(claims.userId, orgId, claims.scopes, "tasks.changeStatus");
				if (!canChangeStatus) return toolError("You don't have permission to change this task's status.");
			}
			if (rest.priority !== undefined) {
				const canChangePriority = await assertMcpAccess(
					claims.userId,
					orgId,
					claims.scopes,
					"tasks.changePriority"
				);
				if (!canChangePriority) return toolError("You don't have permission to change this task's priority.");
			}
			const editFields = ["title", "category", "releaseId", "visible"] as const;
			if (description !== undefined || editFields.some((f) => rest[f] !== undefined)) {
				const canEditAny = await assertMcpAccess(claims.userId, orgId, claims.scopes, "tasks.editAny");
				if (!canEditAny) {
					return toolError(
						"You don't have permission to edit this task's title, description, category, release or visibility — the token is missing the tasks.editAny scope, or your role in this organization doesn't allow it."
					);
				}
			}

			const updates: Record<string, unknown> = { ...rest };
			if (description !== undefined) {
				updates.description = await resolveMarkdownMentions(markdownToProsekitJSON(description), orgId);
			}
			// The update service silently drops foreign-org ids; resolve here so the agent gets a real error.
			if (rest.releaseId) {
				const releaseId = await resolveReleaseId(orgId, rest.releaseId);
				if (!releaseId) return toolError(`No release found for "${rest.releaseId}" in this organization.`);
				updates.releaseId = releaseId;
			}
			const categoryId = rest.category;
			if (categoryId) {
				const category = await db.query.category.findFirst({
					where: (cat) => and(eq(cat.id, categoryId), eq(cat.organizationId, orgId)),
				});
				if (!category) return toolError(`No category found for "${categoryId}" in this organization.`);
			}

			const taskWithData = await updateTaskService({
				orgId,
				taskId,
				existingTask,
				updates,
				actorUserId: claims.userId,
				sseClientId: undefined,
			});

			return toolJson(taskWithData ? taskSummary(taskWithData) : { id: taskId });
		}
	);

	server.registerTool(
		"set_task_labels",
		{
			title: "Set task labels",
			description:
				"Replace the full set of labels on a task (not additive — pass every label id the task should end up with). Use list_labels first to find ids.",
			inputSchema: z.object({
				org: z.string().describe('Organization slug (e.g. "platform") or id.'),
				task: z.string().describe('Task short id (the number in SAY-123, e.g. "123") or task id.'),
				labelIds: z.array(z.string()).describe("The full replacement set of label ids."),
			}),
		},
		async ({ org, task: taskRef, labelIds }) => {
			if (!claims) return toolError("Unauthorized.");

			const resolved = await resolveAndRateLimitOrg(claims.userId, org);
			if ("error" in resolved) return toolError(resolved.error);
			const { orgId } = resolved;

			const allowed = await assertMcpAccess(claims.userId, orgId, claims.scopes, "content.manageLabels");
			if (!allowed) {
				return toolError(
					"You don't have permission to manage labels here — the token is missing the content.manageLabels scope, or your role in this organization doesn't allow it."
				);
			}

			const taskId = await resolveTaskId(orgId, taskRef);
			if (!taskId) return toolError(`No task found for "${taskRef}" in this organization.`);

			try {
				const taskWithData = await updateTaskLabelsService({
					orgId,
					taskId,
					labelIds,
					actorUserId: claims.userId,
					sseClientId: undefined,
				});
				return toolJson(taskWithData ? taskSummary(taskWithData) : { id: taskId });
			} catch (err) {
				if (err instanceof LabelsTaskNotFoundError)
					return toolError(`No task found for "${taskRef}" in this organization.`);
				return toolError(`Failed to update task labels: ${err instanceof Error ? err.message : String(err)}`);
			}
		}
	);

	server.registerTool(
		"set_task_assignees",
		{
			title: "Set task assignees",
			description:
				"Replace the full set of assignees on a task (not additive — pass every user id the task should end up with). Use list_members first to find ids.",
			inputSchema: z.object({
				org: z.string().describe('Organization slug (e.g. "platform") or id.'),
				task: z.string().describe('Task short id (the number in SAY-123, e.g. "123") or task id.'),
				assigneeIds: z.array(z.string()).describe("The full replacement set of assignee user ids."),
			}),
		},
		async ({ org, task: taskRef, assigneeIds }) => {
			if (!claims) return toolError("Unauthorized.");

			const resolved = await resolveAndRateLimitOrg(claims.userId, org);
			if ("error" in resolved) return toolError(resolved.error);
			const { orgId } = resolved;

			const allowed = await assertMcpAccess(claims.userId, orgId, claims.scopes, "tasks.assign");
			if (!allowed) {
				return toolError(
					"You don't have permission to assign tasks here — the token is missing the tasks.assign scope, or your role in this organization doesn't allow it."
				);
			}

			const taskId = await resolveTaskId(orgId, taskRef);
			if (!taskId) return toolError(`No task found for "${taskRef}" in this organization.`);

			try {
				const taskWithData = await updateTaskAssigneesService({
					orgId,
					taskId,
					assigneeIds,
					actorUserId: claims.userId,
					sseClientId: undefined,
				});
				return toolJson(taskWithData ? taskSummary(taskWithData) : { id: taskId });
			} catch (err) {
				if (err instanceof AssigneesTaskNotFoundError)
					return toolError(`No task found for "${taskRef}" in this organization.`);
				if (err instanceof NonMemberAssigneeError)
					return toolError(`${err.message}. Use list_members to find valid ids.`);
				return toolError(`Failed to update task assignees: ${err instanceof Error ? err.message : String(err)}`);
			}
		}
	);
}

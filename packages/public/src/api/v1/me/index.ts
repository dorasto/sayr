import { ApiResult, getBaseUrl, request, type RequestOptions } from "../../../client";
import { ApiSuccess, Organization, TaskPriority, TaskStatus } from "../../../types";

export interface TaskCreated {
    id: string;
    shortId: number;
    title: string;
    orgSlug: string;
    /**
     * What the task was stored as: `"private"` even if you asked for `"public"` when the organization's public page
     * is turned off. Missing from self-hosted servers older than 0.10.0, which can only create public tasks.
     *
     * @since v1.2.0
     */
    visible?: "public" | "private";
    publicPortalUrl: string;
}

export interface CreateTaskInput {
    title: string;
    description?: string;
    status?: TaskStatus;
    priority?: TaskPriority;
    /** Category ID. */
    category?: string;
    /** Organization slug or ID. */
    orgId: string;
    /**
     * Who can see the task. `"private"` (the default) is organization members only; `"public"` is anyone.
     *
     * @since v1.2.0
     */
    visible?: "public" | "private";
    /** Release slug or ID to create the task in. @since v1.2.0 */
    releaseId?: string;
    /** Creates a subtask of this task: its short ID (e.g. `"123"`) or ID. @since v1.2.0 */
    parentId?: string;
    /** Label IDs. Also needs the `content.manageLabels` scope. @since v1.2.0 */
    labelIds?: string[];
    /** User IDs of organization members. Also needs the `tasks.assign` scope. @since v1.2.0 */
    assigneeIds?: string[];
    integration?: {
        id: string;
        name: string;
        platform: string;
    };
    createdBy?: {
        type: "github" | "doras" | "discord" | "slack";
        userId: string;
        name: string;
    }
}

export interface Me {
    id: string;
    name: string | null;
    email: string | null;
    image: string | null;
    createdAt: string;
}

export interface TimelineEventCreated {
    id: string;
}
export interface CreateTimelineEventInput {
    taskId: string;
    orgId: string;
    type: string;
    id: string;
    name: string;
    data?: Record<string, any>;
    createdBy?: {
        type: "github" | "doras" | "discord" | "slack";
        userId: string;
        name?: string;
    } | null;
}

export interface CommentCreated {
    id: string;
}

export interface CommentCreatedInput {
    taskId: string;
    orgId: string;
    content: string;
    visibility: "public" | "internal";
    createdBy?: {
        type: "github" | "doras" | "discord" | "slack";
        userId: string;
        name?: string;
        profileUrl?: string;
    } | null;
}


/** Servers already confirmed to support private tasks, by base URL. */
const privateTaskServers = new Set<string>();

/**
 * Throws unless the server can create private tasks. Older servers ignore `visible` and make every task public, so this
 * is settled before sending one, from the API spec each server publishes. Asked once per server.
 */
async function assertPrivateTasksSupported(baseUrl: string, opts?: RequestOptions): Promise<void> {
    if (privateTaskServers.has(baseUrl)) return;

    let fields: object | undefined;
    try {
        const res = await fetch(`${baseUrl}/v1/openapi.json`, { signal: opts?.signal });
        const spec = res.ok ? await res.json() : null;
        fields = spec?.paths?.["/me/task"]?.post?.requestBody?.content?.["application/json"]?.schema?.properties;
    } catch {
        // Unconfirmed: handled below.
    }
    if (!fields) {
        throw new Error(`Couldn't confirm that ${baseUrl} can create private tasks, so nothing was created.`);
    }
    if (!("visible" in fields)) {
        throw new Error(
            `${baseUrl} is too old to create private tasks, so nothing was created. Update it to 0.10.0 or later, or pass visible: "public".`,
        );
    }
    privateTaskServers.add(baseUrl);
}

/**
 * Authenticated user API — Version 1.
 *
 * @since v1.0.0
 */
export default {
    async get(opts?: RequestOptions): Promise<ApiResult<Me>> {
        try {
            const r = await request<ApiSuccess<Me>>("/v1/me", opts);
            return {
                success: true,
                data: r.data,
                error: null,
            };
        } catch (err: any) {
            return {
                success: false,
                data: null,
                error: err?.message ?? "Failed to fetch user",
            };
        }
    },

    async organizations(
        opts?: RequestOptions,
    ): Promise<ApiResult<Organization[]>> {
        try {
            const r = await request<ApiSuccess<Organization[]>>(
                "/v1/me/organizations",
                opts,
            );
            return {
                success: true,
                data: r.data,
                error: null,
            };
        } catch (err: any) {
            return {
                success: false,
                data: null,
                error: err?.message ?? "Failed to fetch organizations",
            };
        }
    },

    /**
     * Creates a task. Tasks are private unless you pass `visible: "public"`.
     *
     * Servers older than 0.10.0 can only create public tasks. Unless you asked for a public one, this returns an error
     * for them without creating anything.
     *
     * @since v1.0.0
     */
    async createTask(
        body: CreateTaskInput,
        opts?: RequestOptions,
    ): Promise<ApiResult<TaskCreated>> {
        try {
            // Fixed up front, so the task goes to the server that was checked even if `setBaseUrl` is called meanwhile.
            const baseUrl = opts?.baseUrl ?? getBaseUrl();
            if (body.visible !== "public") await assertPrivateTasksSupported(baseUrl, opts);
            const r = await request<ApiSuccess<TaskCreated>>("/v1/me/task", {
                ...opts,
                baseUrl,
                method: "POST",
                body: body as any,
            });
            return {
                success: true,
                data: r.data,
                error: null,
            };
        } catch (err: any) {
            return {
                success: false,
                data: null,
                error: err?.message ?? "Failed to create task",
            };
        }
    },

    async createTimelineEvent(
        body: CreateTimelineEventInput,
        opts?: RequestOptions
    ): Promise<ApiResult<TimelineEventCreated>> {
        try {
            const r = await request<ApiSuccess<TimelineEventCreated>>(
                "/v1/me/timeline_event",
                {
                    ...opts,
                    method: "POST",
                    body: body as any,
                }
            );

            return {
                success: true,
                data: r.data,
                error: null,
            };
        } catch (err: any) {
            return {
                success: false,
                data: null,
                error: err?.message ?? "Failed to create timeline event",
            };
        }
    },

    async createComment(
        body: CommentCreatedInput,
        opts?: RequestOptions
    ): Promise<ApiResult<{ id: string }>> {
        try {
            const r = await request<ApiSuccess<CommentCreated>>(
                "/v1/me/create_comment",
                {
                    ...opts,
                    method: "POST",
                    body: body as any,
                }
            );
            return {
                success: true,
                data: r.data,
                error: null,
            };
        } catch (err: any) {
            return {
                success: false,
                data: null,
                error: err?.message ?? "Failed to create comment",
            };
        }
    },
};
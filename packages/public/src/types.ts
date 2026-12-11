/* =======================
 * Shared
 * ======================= */

export interface ApiSuccess<T> {
    success: true;
    data: T;
}

export interface ApiError {
    success: false;
    error: string;
    message?: string;
    status?: number;
}

export interface Pagination {
    limit: number;
    page: number;
    totalPages: number;
    totalItems: number;
    hasMore: boolean;
}

/* =======================
 * Organization
 * ======================= */

export interface OrganizationMember {
    id: string;
    name: string;
    image: string | null;
}

export interface Organization {
    id: string;
    slug: string;
    name: string;
    logo: string | null;
    bannerImg: string | null;
    eventsUrl: string;
    members: OrganizationMember[];
}

/* =======================
 * Labels
 * ======================= */

export interface Label {
    id: string;
    organizationId: string;
    name: string;
    color: string | null;
    visible: "public" | "private";
    createdAt: string;
}

/* =======================
 * Categories
 * ======================= */

export interface Category {
    id: string;
    organizationId: string;
    name: string;
    color: string | null;
    icon: string | null;
    createdAt: string;
}

/* =======================
 * Tasks
 * ======================= */

export type TaskStatus =
    | "backlog"
    | "todo"
    | "in-progress"
    | "done"
    | "canceled";

export type TaskPriority =
    | "none"
    | "low"
    | "medium"
    | "high"
    | "urgent";

/** A user as embedded in public payloads (task creator, assignee). */
export interface UserSummary {
    id: string;
    name: string | null;
    displayName: string | null;
    image: string | null;
}

export interface Task {
    id: string;
    organizationId: string;
    shortId: number | null;
    visible: "public" | "private";
    createdAt: string;
    updatedAt: string;
    title: string | null;
    /** Raw rich-text (ProseKit) JSON; render `descriptionHtml` / `descriptionMarkdown` instead. */
    description: unknown | null;
    status: TaskStatus;
    priority: TaskPriority;
    createdBy: UserSummary | null;
    category: Category | null;
    /** Public labels only. */
    labels: Label[];
    releaseId: string | null;
    voteCount: number;
    parentId: string | null;
    /** `null` when the task has no description. */
    descriptionHtml: string | null;
    /** `null` when the task has no description. */
    descriptionMarkdown: string | null;
    /**
     * The task's page on the organization's public portal, e.g. `https://acme.sayr.io/42`.
     *
     * @since v1.1.0
     */
    url: string;
}

/* =======================
 * Comments
 * ======================= */

export interface CommentReaction {
    count: number;
    users: string[];
}

export interface Comment {
    id: string;
    organizationId: string;
    taskId: string | null;
    createdAt: string;
    updatedAt: string;
    content: unknown | null;
    contentHtml: string;
    contentMarkdown: string;
    createdBy: {
        name: string | null;
        image: string | null;
    } | null;
    visibility: "public" | "internal";
    source: "sayr" | "github";
    parentId: string | null;
    reactions?: {
        total: number;
        reactions: Record<string, CommentReaction>;
    };
}

/* =======================
 * Releases
 * ======================= */

export type ReleaseStatus =
    | "planned"
    | "in-progress"
    | "released"
    | "archived";

/** A release as `org.release.list` returns it. */
export interface Release {
    id: string;
    organizationId: string;
    name: string;
    slug: string;
    /** Raw rich-text (ProseKit) JSON of the release notes; render `descriptionHtml` / `descriptionMarkdown` instead. */
    description: unknown | null;
    /** Release notes as HTML; `""` when the release has no description. */
    descriptionHtml: string;
    /** Release notes as Markdown; `""` when the release has no description. */
    descriptionMarkdown: string;
    status: ReleaseStatus;
    targetDate: string | null;
    /** Set once the release is published. */
    releasedAt: string | null;
    /** CSS color (e.g. `hsla(…)`). */
    color: string | null;
    /** Icon identifier, as chosen in Sayr. */
    icon: string | null;
    /**
     * Public labels only, by name.
     *
     * @since v1.2.0
     */
    labels: Label[];
    /** User ID of the release lead. */
    leadId: string | null;
    /** User ID of the release's creator. */
    createdBy: string | null;
    createdAt: string;
    updatedAt: string;
    /**
     * The release's page on the organization's public portal, e.g. `https://acme.sayr.io/releases/v1-0`.
     *
     * @since v1.1.0
     */
    url: string;
}

/** A GitHub pull request linked to a release. `body` is always `null` on the public API. */
export interface ReleasePullRequest {
    id: string;
    repositoryId: string;
    organizationId: string;
    taskId: string | null;
    releaseId: string | null;
    prNumber: number;
    prUrl: string;
    title: string;
    body: null;
    headSha: string;
    baseBranch: string;
    headBranch: string;
    /** `open` | `closed` */
    state: string;
    merged: boolean;
    mergeCommitSha: string | null;
    createdAt: string;
    updatedAt: string;
}

/** A public task inside a release: a {@link Task} plus its assignees. */
export interface ReleaseTask extends Task {
    assignees: UserSummary[];
}

/** A release as `org.release.get` returns it: the release, its linked pull requests and its public tasks. */
export interface ReleaseDetail extends Release {
    githubPullRequests: ReleasePullRequest[];
    /** Public tasks only, ordered by short ID. */
    tasks: ReleaseTask[];
}
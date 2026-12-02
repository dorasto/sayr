export type ServerEventMessageType =
    | "CONNECTION_STATUS"
    | "ERROR"
    | "UPDATE_ORG"
    | "CREATE_TASK"
    | "UPDATE_TASK"
    | "UPDATE_TASK_COMMENTS"
    | "UPDATE_TASK_VOTE"
    | "UPDATE_LABELS"
    | "UPDATE_VIEWS"
    | "UPDATE_CATEGORIES"
    | "UPDATE_ISSUE_TEMPLATES"
    /** A release was created, updated, published, or its linked pull requests changed. Refetch releases. @since v1.1.0 */
    | "UPDATE_RELEASES"
    /** A release was deleted (`data.releaseId`). @since v1.1.0 */
    | "DELETE_RELEASE"
    /** A release's public status updates changed (`data.releaseId`). @since v1.1.0 */
    | "UPDATE_RELEASE_STATUS_UPDATES"
    /** A release's public comments changed (`data.releaseId`). @since v1.1.0 */
    | "UPDATE_RELEASE_COMMENTS";

/**
 * String enum replacement for WS event names.
 * Use this instead of raw strings.
 */
export const ServerEvent_EVENTS: Record<ServerEventMessageType, ServerEventMessageType> = {
    CONNECTION_STATUS: "CONNECTION_STATUS",
    ERROR: "ERROR",
    UPDATE_ORG: "UPDATE_ORG",
    CREATE_TASK: "CREATE_TASK",
    UPDATE_TASK: "UPDATE_TASK",
    UPDATE_TASK_COMMENTS: "UPDATE_TASK_COMMENTS",
    UPDATE_TASK_VOTE: "UPDATE_TASK_VOTE",
    UPDATE_LABELS: "UPDATE_LABELS",
    UPDATE_VIEWS: "UPDATE_VIEWS",
    UPDATE_CATEGORIES: "UPDATE_CATEGORIES",
    UPDATE_ISSUE_TEMPLATES: "UPDATE_ISSUE_TEMPLATES",
    UPDATE_RELEASES: "UPDATE_RELEASES",
    DELETE_RELEASE: "DELETE_RELEASE",
    UPDATE_RELEASE_STATUS_UPDATES: "UPDATE_RELEASE_STATUS_UPDATES",
    UPDATE_RELEASE_COMMENTS: "UPDATE_RELEASE_COMMENTS",
};

export interface ServerEventMessage<T = unknown> {
    type: ServerEventMessageType;
    scope: "PUBLIC";
    data: T;
    meta?: { ts: number };
}
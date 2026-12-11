export const TASK_VISIBILITIES = ["public", "private"] as const;
export type TaskVisibility = (typeof TASK_VISIBILITIES)[number];

export const TASK_STATUSES = ["backlog", "todo", "in-progress", "done", "canceled"] as const;
export const TASK_PRIORITIES = ["none", "low", "medium", "high", "urgent"] as const;

/**
 * The visibility a new task is stored with. Private unless the caller asked for public, and always private while
 * the organization's public page is off.
 */
export function resolveNewTaskVisibility(requested: unknown, publicPageEnabled: boolean): TaskVisibility {
	return publicPageEnabled && requested === "public" ? "public" : "private";
}

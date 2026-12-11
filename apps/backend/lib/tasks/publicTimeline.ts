import { db, type getTaskTimeline } from "@repo/database";
import { and, eq, inArray } from "drizzle-orm";

type TimelineEvent = Awaited<ReturnType<typeof getTaskTimeline>>[number];

/** Values are stored as JSON text inside a jsonb column, so a value may need a second parse. */
function decode(value: unknown): unknown {
	if (typeof value !== "string") return value;
	try {
		return JSON.parse(value);
	} catch {
		return value;
	}
}

function stringField(value: unknown, key: string): string | null {
	if (typeof value !== "object" || value === null) return null;
	const field = (value as Record<string, unknown>)[key];
	return typeof field === "string" ? field : null;
}

/** The other task an event points at. `null`: the event isn't about another task. `""`: it is, but can't be told. */
function relatedTaskId(event: Pick<TimelineEvent, "eventType" | "fromValue" | "toValue">): string | null {
	const value = decode(event.toValue) ?? decode(event.fromValue);
	switch (event.eventType) {
		case "parent_added":
		case "parent_removed":
		case "subtask_added":
		case "subtask_removed":
			return typeof value === "string" ? value : "";
		case "relation_added":
			return stringField(value, "relatedTaskId") ?? "";
		// Only the deleted relation's own id is stored.
		case "relation_removed":
			return "";
		case "task_mentioned":
			return stringField(value, "sourceTaskId") ?? "";
		default:
			return null;
	}
}

/**
 * A public task's timeline as a non-member may see it: events about another task only when that task is public, and
 * label ids only for public labels. Anything that can't be confirmed public is left out.
 */
export function filterPublicTimeline<T extends Pick<TimelineEvent, "eventType" | "fromValue" | "toValue">>(
	events: T[],
	publicTaskIds: Set<string>,
	publicLabelIds: Set<string>
): T[] {
	return events.flatMap((event) => {
		const taskId = relatedTaskId(event);
		if (taskId !== null && !publicTaskIds.has(taskId)) return [];

		if (event.eventType === "label_added" || event.eventType === "label_removed") {
			const labelId = decode(event.toValue) ?? decode(event.fromValue);
			return typeof labelId === "string" && publicLabelIds.has(labelId) ? [event] : [];
		}
		if (event.eventType === "created") {
			const value = decode(event.toValue);
			if (typeof value === "object" && value !== null && "labels" in value) {
				const labels = Array.isArray(value.labels) ? value.labels.filter((id) => publicLabelIds.has(id)) : [];
				// Same encoding as the stored value.
				const toValue =
					typeof event.toValue === "string" ? JSON.stringify({ ...value, labels }) : { ...value, labels };
				return [{ ...event, toValue }];
			}
		}
		return [event];
	});
}

/** Loads what `filterPublicTimeline` needs and applies it. */
export async function toPublicTimeline(orgId: string, events: TimelineEvent[]): Promise<TimelineEvent[]> {
	const taskIds = [...new Set(events.map(relatedTaskId).filter((id): id is string => Boolean(id)))];
	const [tasks, labels] = await Promise.all([
		taskIds.length > 0
			? db.query.task.findMany({
					where: (t) => and(eq(t.organizationId, orgId), eq(t.visible, "public"), inArray(t.id, taskIds)),
					columns: { id: true },
				})
			: [],
		db.query.label.findMany({
			where: (l) => and(eq(l.organizationId, orgId), eq(l.visible, "public")),
			columns: { id: true },
		}),
	]);
	return filterPublicTimeline(events, new Set(tasks.map((t) => t.id)), new Set(labels.map((l) => l.id)));
}

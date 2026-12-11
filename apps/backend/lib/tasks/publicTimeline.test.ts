import { describe, expect, it } from "bun:test";
import { filterPublicTimeline } from "./publicTimeline";

type Event = Parameters<typeof filterPublicTimeline>[0][number];

// `addLogEventTask` stringifies values before they reach the jsonb column.
const event = (eventType: Event["eventType"], to: unknown, from: unknown = null): Event => ({
	eventType,
	fromValue: from === null ? null : JSON.stringify(from),
	toValue: to === null ? null : JSON.stringify(to),
});

const filter = (events: Event[]) => filterPublicTimeline(events, new Set(["pub"]), new Set(["bug"]));

describe("filterPublicTimeline", () => {
	it("keeps events about public tasks and drops those about private ones", () => {
		const kept = [
			event("subtask_added", "pub"),
			event("parent_removed", null, "pub"),
			event("relation_added", { type: "related", relatedTaskId: "pub" }),
			event("task_mentioned", { sourceTaskId: "pub" }),
		];
		const dropped = [
			event("subtask_added", "priv"),
			event("parent_added", "priv"),
			event("parent_removed", null, "priv"),
			event("relation_added", { type: "related", relatedTaskId: "priv" }),
			event("relation_removed", null, "relation-id"),
			event("task_mentioned", { sourceTaskId: "priv" }),
		];
		expect(filter([...kept, ...dropped])).toEqual(kept);
	});

	it("only shows public label ids", () => {
		const bug = event("label_added", "bug");
		expect(filter([bug, event("label_added", "secret"), event("label_removed", "secret")])).toEqual([bug]);

		const [created] = filter([event("created", { title: "Hi", labels: ["bug", "secret"] })]);
		expect(JSON.parse(String(created?.toValue))).toEqual({ title: "Hi", labels: ["bug"] });
	});

	it("leaves other events alone", () => {
		const events = [event("status_change", "done", "todo"), event("priority_change", "high", "low")];
		expect(filter(events)).toEqual(events);
	});
});

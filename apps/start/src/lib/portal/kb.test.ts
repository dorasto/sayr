import { describe, expect, it } from "vitest";
import { filterArticlesByTag, getAdjacentArticles, getRecentlyUpdated, toHeadingDepths, uniqueHeadingIds } from "./kb";

describe("uniqueHeadingIds", () => {
	it("slugifies and numbers repeats", () => {
		expect(uniqueHeadingIds(["Install the app", "Setup", "Setup", "Setup"])).toEqual([
			"install-the-app",
			"setup",
			"setup-2",
			"setup-3",
		]);
	});

	it("falls back to section for headings without text", () => {
		expect(uniqueHeadingIds(["", "!!", "Done"])).toEqual(["section", "section-2", "done"]);
	});
});

describe("toHeadingDepths", () => {
	it("makes the shallowest level 0", () => {
		expect(toHeadingDepths([2, 3, 2, 4])).toEqual([0, 1, 0, 2]);
		expect(toHeadingDepths([])).toEqual([]);
	});
});

describe("getAdjacentArticles", () => {
	const list = [{ id: "a" }, { id: "b" }, { id: "c" }];

	it("returns the neighbours", () => {
		expect(getAdjacentArticles(list, "b")).toEqual({ previous: { id: "a" }, next: { id: "c" } });
	});

	it("returns null at the ends and for unknown ids", () => {
		expect(getAdjacentArticles(list, "a").previous).toBeNull();
		expect(getAdjacentArticles(list, "c").next).toBeNull();
		expect(getAdjacentArticles(list, "x")).toEqual({ previous: null, next: null });
	});
});

describe("filterArticlesByTag", () => {
	it("keeps articles with the tag, in order", () => {
		const list = [
			{ id: "a", tags: [{ id: "t1" }] },
			{ id: "b", tags: [] },
			{ id: "c", tags: [{ id: "t2" }, { id: "t1" }] },
		];
		expect(filterArticlesByTag(list, "t1").map((a) => a.id)).toEqual(["a", "c"]);
	});
});

describe("getRecentlyUpdated", () => {
	it("sorts newest first and limits", () => {
		const list = [
			{ id: "a", updatedAt: "2026-01-01T00:00:00Z" },
			{ id: "b", updatedAt: "2026-03-01T00:00:00Z" },
			{ id: "c", updatedAt: "2026-02-01T00:00:00Z" },
		];
		expect(getRecentlyUpdated(list, 2).map((a) => a.id)).toEqual(["b", "c"]);
	});
});

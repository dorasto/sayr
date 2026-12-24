import type { KbAdminArticle } from "@repo/database";
import { describe, expect, it } from "vitest";
import {
	type ArticleItem,
	articlesAffectedByCollectionVisibility,
	buildArticleItems,
	extractArticleFieldValue,
	getArticleStatus,
	type KbCollection,
	moveArticleInCollection,
	resolveArticleDrop,
	sortArticles,
	upsertArticles,
} from "./article-board-model";

function collection(id: string, position: number, visible: KbCollection["visible"] = "public"): KbCollection {
	return {
		id,
		organizationId: "org",
		name: `Collection ${id}`,
		slug: id,
		description: null,
		visible,
		position,
		createdBy: null,
		createdAt: new Date("2026-01-01"),
		updatedAt: new Date("2026-01-01"),
	};
}

function article(id: string, overrides: Partial<KbAdminArticle> = {}): KbAdminArticle {
	return {
		id,
		organizationId: "org",
		collectionId: "a",
		title: `Article ${id}`,
		slug: id,
		visible: "public",
		position: 0,
		authorId: null,
		publishedAt: null,
		publishedBy: null,
		publishedVersion: 0,
		createdAt: new Date("2026-01-01"),
		updatedAt: new Date("2026-01-01"),
		tags: [],
		author: null,
		draftUpdatedAt: null,
		hasUnpublishedChanges: false,
		votes: { up: 0, down: 0 },
		...overrides,
	};
}

const COLLECTIONS = [collection("b", 1), collection("a", 0, "private")];

function items(articles: KbAdminArticle[]): ArticleItem[] {
	return buildArticleItems(articles, COLLECTIONS);
}

describe("buildArticleItems", () => {
	it("joins collections and orders by collection then article position", () => {
		const result = items([
			article("1", { collectionId: "b", position: 0 }),
			article("2", { collectionId: "a", position: 1 }),
			article("3", { collectionId: "a", position: 0 }),
		]);
		expect(result.map((r) => r.id)).toEqual(["3", "2", "1"]);
		expect(result[0]?.collection).toMatchObject({ id: "a", visible: "private" });
	});
});

describe("status and filters", () => {
	it("is a draft until published", () => {
		expect(getArticleStatus({ publishedAt: null })).toBe("draft");
		expect(getArticleStatus({ publishedAt: new Date() })).toBe("published");
	});

	it("extracts filter values", () => {
		const [item] = items([
			article("1", { tags: [{ id: "t1", name: "Setup", color: null, visible: "public" }], authorId: "u1" }),
		]);
		if (!item) throw new Error("missing item");
		expect(extractArticleFieldValue(item, "collection")).toBe("a");
		expect(extractArticleFieldValue(item, "tag")).toEqual(["t1"]);
		expect(extractArticleFieldValue(item, "author")).toBe("u1");
		expect(extractArticleFieldValue(item, "status")).toBe("draft");
	});
});

describe("resolveArticleDrop", () => {
	const [item] = items([article("1")]);
	if (!item) throw new Error("missing item");

	it("moves to another collection only on the collection grouping", () => {
		expect(resolveArticleDrop({ item, grouping: "collection", groupId: "b", subGrouping: "none" })).toEqual({
			collectionId: "b",
		});
		expect(resolveArticleDrop({ item, grouping: "collection", groupId: "a", subGrouping: "none" })).toBeNull();
		expect(resolveArticleDrop({ item, grouping: "status", groupId: "published", subGrouping: "none" })).toBeNull();
	});
});

describe("sortArticles", () => {
	const list = items([
		article("1", { title: "Beta", publishedAt: null }),
		article("2", { title: "Alpha", publishedAt: new Date("2026-02-01") }),
	]);

	it("keeps the manual order for none", () => {
		expect(sortArticles(list, "none" as never, "asc")).toBe(list);
	});

	it("sorts by title and puts unpublished last", () => {
		expect(sortArticles(list, "title", "asc").map((a) => a.id)).toEqual(["2", "1"]);
		expect(sortArticles(list, "publishedAt", "desc").map((a) => a.id)).toEqual(["2", "1"]);
	});
});

describe("moveArticleInCollection", () => {
	const list = [
		{ id: "1", collectionId: "a", position: 0 },
		{ id: "2", collectionId: "a", position: 1 },
		{ id: "3", collectionId: "b", position: 0 },
	];

	it("swaps with the neighbour in the same collection", () => {
		expect(moveArticleInCollection(list, "2", "up")).toEqual({ collectionId: "a", ids: ["2", "1"] });
		expect(moveArticleInCollection(list, "1", "down")).toEqual({ collectionId: "a", ids: ["2", "1"] });
	});

	it("can't move past either end", () => {
		expect(moveArticleInCollection(list, "1", "up")).toBeNull();
		expect(moveArticleInCollection(list, "3", "down")).toBeNull();
	});
});

describe("articlesAffectedByCollectionVisibility", () => {
	const published = new Date("2026-02-01");
	const list = buildArticleItems(
		[
			article("live", { collectionId: "b", publishedAt: published }),
			article("draft", { collectionId: "b" }),
			article("privateArticle", { collectionId: "b", publishedAt: published, visible: "private" }),
			article("waiting", { collectionId: "a", publishedAt: published }),
		],
		COLLECTIONS
	);

	it("lists live articles when making a collection private", () => {
		expect(articlesAffectedByCollectionVisibility(list, "b", "private").map((a) => a.id)).toEqual(["live"]);
	});

	it("lists published public articles when making a collection public", () => {
		expect(articlesAffectedByCollectionVisibility(list, "a", "public").map((a) => a.id)).toEqual(["waiting"]);
	});
});

describe("upsertArticles", () => {
	it("replaces existing rows and appends new ones", () => {
		const result = upsertArticles([article("1"), article("2")], [article("2", { title: "New" }), article("3")]);
		expect(result.map((a) => [a.id, a.title])).toEqual([
			["1", "Article 1"],
			["2", "New"],
			["3", "Article 3"],
		]);
	});
});

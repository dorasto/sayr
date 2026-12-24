import { describe, expect, it } from "bun:test";
import {
	checkKbWrite,
	type KbUsage,
	type KbWriteAction,
} from "./knowledge-base";

const EMPTY: KbUsage = { collections: 0, articles: 0 };
const AT_FREE_LIMIT: KbUsage = { collections: 1, articles: 3 };

function free(usage: KbUsage, action: KbWriteAction) {
	return checkKbWrite("cloud", "free", usage, action);
}

describe("checkKbWrite on the free plan", () => {
	it("allows the first public collection, and no second one", () => {
		expect(
			free(EMPTY, { type: "createCollection", visibility: "public" }).allowed,
		).toBe(true);
		expect(
			free(
				{ collections: 1, articles: 0 },
				{ type: "createCollection", visibility: "public" },
			),
		).toMatchObject({
			allowed: false,
			reason: "collectionLimit",
		});
	});

	it("allows up to 3 articles", () => {
		const create: KbWriteAction = {
			type: "createArticle",
			visibility: "public",
			collectionVisibility: "public",
		};
		expect(free({ collections: 1, articles: 2 }, create).allowed).toBe(true);
		expect(free(AT_FREE_LIMIT, create)).toMatchObject({
			allowed: false,
			reason: "articleLimit",
		});
	});

	it("still allows editing at the limit", () => {
		expect(
			free(AT_FREE_LIMIT, {
				type: "editArticle",
				visibility: "public",
				collectionVisibility: "public",
			}).allowed,
		).toBe(true);
		expect(
			free(AT_FREE_LIMIT, { type: "editCollection", visibility: "public" })
				.allowed,
		).toBe(true);
	});

	it("blocks private content in every form", () => {
		const denied: KbWriteAction[] = [
			{ type: "createCollection", visibility: "private" },
			{
				type: "createArticle",
				visibility: "private",
				collectionVisibility: "public",
			},
			{
				type: "createArticle",
				visibility: "public",
				collectionVisibility: "private",
			},
			{
				type: "editCollection",
				visibility: "public",
				nextVisibility: "private",
			},
			{ type: "editCollection", visibility: "private" },
			{
				type: "editArticle",
				visibility: "private",
				collectionVisibility: "public",
			},
			{
				type: "editArticle",
				visibility: "public",
				collectionVisibility: "private",
			},
			{
				type: "editArticle",
				visibility: "public",
				collectionVisibility: "public",
				nextVisibility: "private",
			},
			{
				type: "editArticle",
				visibility: "public",
				collectionVisibility: "public",
				targetCollectionVisibility: "private",
			},
		];
		for (const action of denied) {
			expect(free(EMPTY, action)).toMatchObject({
				allowed: false,
				reason: "privateContent",
			});
		}
	});

	it("makes everything read-only when over the limit after a downgrade, but allows deleting", () => {
		const downgraded: KbUsage = { collections: 3, articles: 10 };
		expect(
			free(downgraded, {
				type: "editArticle",
				visibility: "public",
				collectionVisibility: "public",
			}),
		).toMatchObject({ allowed: false, reason: "overLimit" });
		expect(
			free(downgraded, { type: "editCollection", visibility: "public" }),
		).toMatchObject({
			allowed: false,
			reason: "overLimit",
		});
		expect(free(downgraded, { type: "delete" }).allowed).toBe(true);
		expect(
			free({ collections: 1, articles: 4 }, { type: "delete" }).allowed,
		).toBe(true);
	});

	it("allows public tags and blocks private ones", () => {
		expect(free(EMPTY, { type: "editTag", visibility: "public" }).allowed).toBe(
			true,
		);
		expect(
			free(EMPTY, { type: "editTag", visibility: "private" }),
		).toMatchObject({
			allowed: false,
			reason: "privateContent",
		});
		expect(
			free(EMPTY, {
				type: "editTag",
				visibility: "public",
				nextVisibility: "private",
			}),
		).toMatchObject({ allowed: false, reason: "privateContent" });
	});

	it("treats an unknown plan as free", () => {
		expect(
			checkKbWrite(
				"cloud",
				null,
				{ collections: 1, articles: 0 },
				{ type: "createCollection", visibility: "public" },
			).allowed,
		).toBe(false);
	});
});

describe("checkKbWrite without limits", () => {
	const lots: KbUsage = { collections: 50, articles: 5000 };
	const actions: KbWriteAction[] = [
		{ type: "createCollection", visibility: "private" },
		{ type: "editTag", visibility: "private" },
		{
			type: "createArticle",
			visibility: "private",
			collectionVisibility: "private",
		},
		{
			type: "editArticle",
			visibility: "private",
			collectionVisibility: "private",
			nextVisibility: "public",
		},
	];

	it("allows everything on Pro", () => {
		for (const action of actions)
			expect(checkKbWrite("cloud", "pro", lots, action).allowed).toBe(true);
	});

	it("allows everything on self-hosted editions, whatever the plan field says", () => {
		for (const edition of ["community", "enterprise"] as const) {
			for (const action of actions)
				expect(checkKbWrite(edition, "free", lots, action).allowed).toBe(true);
		}
	});
});

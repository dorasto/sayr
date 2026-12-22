import { describe, expect, it } from "bun:test";
import { isKbArticlePublic, isKbCollectionPublic, type KbVisibility } from "./knowledgeBaseVisibility";

const VISIBILITIES: KbVisibility[] = ["public", "private"];
const PUBLISHED_STATES = [
	{ name: "published", publishedAt: new Date("2026-12-01T00:00:00Z") },
	{ name: "draft only", publishedAt: null },
];

describe("isKbCollectionPublic", () => {
	it("is public only when marked public", () => {
		expect(isKbCollectionPublic({ visible: "public" })).toBe(true);
		expect(isKbCollectionPublic({ visible: "private" })).toBe(false);
	});
});

describe("isKbArticlePublic", () => {
	for (const collectionVisible of VISIBILITIES) {
		for (const articleVisible of VISIBILITIES) {
			for (const state of PUBLISHED_STATES) {
				const expected =
					collectionVisible === "public" && articleVisible === "public" && state.publishedAt !== null;
				it(`${articleVisible} ${state.name} article in a ${collectionVisible} collection is ${expected ? "public" : "hidden"}`, () => {
					expect(
						isKbArticlePublic({
							visible: articleVisible,
							publishedAt: state.publishedAt,
							collection: { visible: collectionVisible },
						})
					).toBe(expected);
				});
			}
		}
	}
});

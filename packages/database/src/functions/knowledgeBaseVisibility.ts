/*
 * The one rule for whether knowledge base content is public. Kept free of database imports so it can be tested on
 * its own; `kbArticlePublicWhere` in `knowledgeBase.ts` is the same rule as a SQL condition and must stay in sync.
 */

export type KbVisibility = "public" | "private";

export interface KbArticleVisibilityInput {
	visible: KbVisibility;
	publishedAt: Date | null;
	collection: { visible: KbVisibility };
}

/** A collection is public when it is marked public. */
export function isKbCollectionPublic(collection: { visible: KbVisibility }): boolean {
	return collection.visible === "public";
}

/**
 * An article is public only when it is published, marked public, and in a public collection. Drafts are never
 * public, whatever this returns: only the published copy is ever served.
 */
export function isKbArticlePublic(article: KbArticleVisibilityInput): boolean {
	return article.publishedAt !== null && article.visible === "public" && isKbCollectionPublic(article.collection);
}

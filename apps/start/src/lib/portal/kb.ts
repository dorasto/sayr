import { generateSlug } from "@repo/util";

/** A heading in a public article, for its "On this page" list. `depth` is 0 for the article's top heading level. */
export interface KbHeading {
	id: string;
	text: string;
	depth: number;
}

/**
 * Anchor ids for an article's headings, in order: the slugified text, with `-2`, `-3`… on repeats, and `section` for
 * headings with no usable text.
 */
export function uniqueHeadingIds(texts: ReadonlyArray<string>): string[] {
	const seen = new Map<string, number>();
	return texts.map((text) => {
		const base = generateSlug(text) || "section";
		const count = (seen.get(base) ?? 0) + 1;
		seen.set(base, count);
		return count === 1 ? base : `${base}-${count}`;
	});
}

/** Heading levels (1-6) to `depth` values, so the shallowest level used in the article is 0. */
export function toHeadingDepths(levels: ReadonlyArray<number>): number[] {
	if (levels.length === 0) return [];
	const top = Math.min(...levels);
	return levels.map((level) => level - top);
}

/** The articles either side of `articleId` in its collection's order, or null at either end. */
export function getAdjacentArticles<T extends { id: string }>(
	articles: ReadonlyArray<T>,
	articleId: string
): { previous: T | null; next: T | null } {
	const index = articles.findIndex((a) => a.id === articleId);
	if (index === -1) return { previous: null, next: null };
	return { previous: articles[index - 1] ?? null, next: articles[index + 1] ?? null };
}

/** Articles carrying the tag, in their existing order. */
export function filterArticlesByTag<T extends { tags: ReadonlyArray<{ id: string }> }>(
	articles: ReadonlyArray<T>,
	tagId: string
): T[] {
	return articles.filter((a) => a.tags.some((t) => t.id === tagId));
}

/** The most recently updated articles first, at most `limit`. */
export function getRecentlyUpdated<T extends { updatedAt: string | Date }>(
	articles: ReadonlyArray<T>,
	limit: number
): T[] {
	return [...articles]
		.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
		.slice(0, limit);
}

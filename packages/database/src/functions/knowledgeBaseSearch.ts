/*
 * Knowledge base search input handling (SAY-127). Kept free of database imports so it can be tested on its own;
 * `searchKbArticles` in `knowledgeBase.ts` runs the query.
 */

/** Words searched at most; anything after is ignored. */
export const KB_SEARCH_MAX_WORDS = 8;

/** Characters of the query kept, before splitting into words. */
export const KB_SEARCH_MAX_LENGTH = 200;

/** The query trimmed and capped, or "" when there's nothing to search for. */
export function normalizeKbSearchText(input: string): string {
	return input.trim().replace(/\s+/g, " ").slice(0, KB_SEARCH_MAX_LENGTH);
}

/**
 * A `to_tsquery` string matching every word as a prefix ("pass res" → "pass:* & res:*"), so results show up while
 * the last word is still being typed. Only letters and digits survive, so the result is always valid tsquery syntax.
 * Null when the input has no words.
 */
export function toKbTsQuery(input: string): string | null {
	const words =
		normalizeKbSearchText(input)
			.toLowerCase()
			.match(/[\p{L}\p{N}]+/gu) ?? [];
	const unique = [...new Set(words)].slice(0, KB_SEARCH_MAX_WORDS);
	if (unique.length === 0) return null;
	return unique.map((word) => `${word}:*`).join(" & ");
}

/** An ILIKE pattern matching `text` anywhere, with `%`, `_` and `\` in it taken literally. */
export function kbContainsPattern(text: string): string {
	return `%${text.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

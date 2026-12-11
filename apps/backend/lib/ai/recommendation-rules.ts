import type { schema } from "@repo/database";

/**
 * The parts of the Recommendations feature that are decided by rules, not by
 * the model: which options it is offered, and which of its answers are kept.
 */

const CLOSED_STATUSES = new Set<string>(["done", "canceled"]);

/** Labels that ask for someone to pick a task up, matched by their conventional names. */
const CONTRIBUTOR_CALL_LABEL = /\b(help[\s-]?wanted|good[\s-]first[\s-]issue|open to contributions?|up for grabs)\b/i;

/** A label or category must be on at least this many similar tasks, and this share of them, to count as evidence. */
const MIN_EVIDENCE_COUNT = 2;
const MIN_EVIDENCE_SHARE = 1 / 3;

/** Word-overlap fallback: shared words needed, and the share of the candidate's title they must cover. */
const MIN_SHARED_WORDS = 2;
const MIN_TITLE_COVERAGE = 0.5;

export function isClosedStatus(status: string | null | undefined): boolean {
	return CLOSED_STATUSES.has(status ?? "");
}

/** Work can only be added to a release that hasn't shipped or been archived. */
export function isOpenRelease(release: Pick<schema.releaseType, "status">): boolean {
	return release.status === "planned" || release.status === "in-progress";
}

/** "Help wanted" and similar only make sense while nobody has picked the task up. */
export function canSuggestLabel(labelName: string, taskIsPickedUp: boolean): boolean {
	return !(taskIsPickedUp && CONTRIBUTOR_CALL_LABEL.test(labelName));
}

/**
 * Whether the text names this person. The model knows nothing else about the
 * members, so without a name any assignee it picks is a guess.
 */
export function mentionsPerson(text: string, names: (string | null | undefined)[]): boolean {
	const normalize = (value: string) =>
		` ${value
			.toLowerCase()
			.replace(/[^\p{L}\p{N}]+/gu, " ")
			.trim()} `;
	const haystack = normalize(text);
	return names.some((name) => {
		const needle = normalize(name ?? "");
		return needle.trim().length > 1 && haystack.includes(needle);
	});
}

/**
 * Short reference for an option in the prompt, e.g. "L3". A small model asked
 * to copy back a UUID sometimes returns the one next to it.
 */
export function optionRef(prefix: string, index: number): string {
	return `${prefix}${index + 1}`;
}

/** The option a reference from the model points at, if it is a real one. */
export function resolveOption<T>(prefix: string, ref: unknown, options: T[]): T | undefined {
	return options.find((_, index) => optionRef(prefix, index) === ref);
}

/** Ids of the options that resolved, without repeats. */
export function uniqueIds(options: ({ id: string } | undefined)[]): string[] {
	return [...new Set(options.flatMap((option) => (option ? [option.id] : [])))];
}

/** "blocking" means this task has to finish before the other one, so both must still be open. */
export function isRelationPossible(type: string, taskStatus: string | null, otherStatus: string | null): boolean {
	return type !== "blocking" || !(isClosedStatus(taskStatus) || isClosedStatus(otherStatus));
}

const STOPWORDS = new Set([
	"the",
	"a",
	"an",
	"and",
	"or",
	"to",
	"of",
	"in",
	"on",
	"for",
	"is",
	"are",
	"this",
	"that",
	"with",
	"as",
	"at",
	"by",
	"from",
	"it",
	"be",
	"was",
	"were",
]);

export function tokenize(text: string): Set<string> {
	return new Set(
		text
			.toLowerCase()
			.split(/[^a-z0-9]+/)
			.filter((w) => w.length > 2 && !STOPWORDS.has(w))
	);
}

/**
 * Local relevance score between the current task and a candidate's title, for
 * tasks with no embedding. Returns 0 unless the two share enough words: a
 * single common word ("page", "task") matches most of an org's tasks.
 */
export function scoreOverlap(sourceWords: Set<string>, candidateTitle: string): number {
	const candidateWords = tokenize(candidateTitle);
	if (candidateWords.size === 0 || sourceWords.size === 0) return 0;
	let overlap = 0;
	for (const w of candidateWords) if (sourceWords.has(w)) overlap++;
	if (overlap < MIN_SHARED_WORDS || overlap / candidateWords.size < MIN_TITLE_COVERAGE) return 0;
	return overlap / Math.sqrt(sourceWords.size * candidateWords.size);
}

/**
 * Turns the labels or categories used on similar tasks into explicit facts for
 * the prompt ("X appears on 4/6 similar tasks"). One-off uses are left out:
 * the model reads anything listed here as a reason to suggest it.
 */
export function buildFrequencyEvidence<N>(
	neighbors: N[],
	getIds: (n: N) => string[],
	candidates: { id: string; name: string }[]
): string | null {
	const freq = new Map<string, number>();
	for (const n of neighbors) {
		for (const id of getIds(n)) freq.set(id, (freq.get(id) ?? 0) + 1);
	}
	const lines = candidates
		.map((c) => ({ c, count: freq.get(c.id) ?? 0 }))
		.filter((e) => e.count >= MIN_EVIDENCE_COUNT && e.count / neighbors.length >= MIN_EVIDENCE_SHARE)
		.sort((a, b) => b.count - a.count)
		.map((e) => `- "${e.c.name}" appears on ${e.count}/${neighbors.length} similar tasks`);
	if (lines.length === 0) return null;
	return `Evidence from the ${neighbors.length} most similar tasks in this organisation:\n${lines.join("\n")}`;
}

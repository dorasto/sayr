/**
 * Finding Sayr task references in GitHub text (commit messages, PR titles/bodies, issue bodies,
 * comments) and branch names. Shared by the backend webhook and the worker so both read the same
 * formats.
 */

export type TaskReference = {
	/** The keyword as written ("Fixes", "Ref", …), or "Ref" for a bare task key like `SAY-12`. */
	keyword: string;
	/** The task's numeric short id within the organization. */
	taskKey: number;
};

const KEYWORDS = ["Fixes", "Fixed", "Closes", "Closed", "Resolves", "Resolved", "Blocked by", "Ref", "Sayr"];

function escapeRegex(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Task references in `text`. `orgShortId` is the prefix of the organization the repository is
 * connected to (e.g. "SAY"); keys with any other prefix are ignored.
 *
 * - Keyword + number: `Ref 12`, `Ref #12`, `Fixes: 12`
 * - Keyword + key: `Ref SAY-12`, `Fixes SAY-12`
 * - Bare key: `SAY-12` on its own links the task (reported as "Ref")
 *
 * Keywords and prefixes are case-insensitive.
 */
export function extractTaskReferences(text: string, orgShortId?: string | null): TaskReference[] {
	if (!text) return [];

	const prefix = orgShortId?.trim() ? escapeRegex(orgShortId.trim()) : null;
	// After a keyword: "12", "#12", or (with a known prefix) "SAY-12".
	const target = prefix ? `(?:#?(\\d+)|${prefix}-(\\d+))` : "#?(\\d+)";
	const keywordRegex = new RegExp(`\\b(${KEYWORDS.join("|")})[\\s:#-]*${target}\\b`, "gi");

	const found: { index: number; end: number; ref: TaskReference }[] = [];

	for (const match of text.matchAll(keywordRegex)) {
		const taskKey = Number(match[2] ?? match[3]);
		if (!Number.isInteger(taskKey)) continue;
		const keyword = KEYWORDS.find((k) => k.toLowerCase() === match[1]?.toLowerCase()) ?? match[1] ?? "";
		found.push({ index: match.index, end: match.index + match[0].length, ref: { keyword, taskKey } });
	}

	if (prefix) {
		// A bare key, not inside a word/path/URL ("foo/SAY-12", "xSAY-12") and not already part of a
		// keyword match.
		const bareRegex = new RegExp(`(?<![\\w/.#-])${prefix}-(\\d+)\\b`, "gi");
		for (const match of text.matchAll(bareRegex)) {
			const index = match.index;
			if (found.some((f) => index >= f.index && index < f.end)) continue;
			const taskKey = Number(match[1]);
			if (!Number.isInteger(taskKey)) continue;
			found.push({ index, end: index + match[0].length, ref: { keyword: "Ref", taskKey } });
		}
	}

	return found.sort((a, b) => a.index - b.index).map((f) => f.ref);
}

/**
 * The task short id a branch name points at, using the organization's prefix: `SAY-12`, `SAY12`,
 * `say_12`, `feature/SAY-12-dark-mode`. Null when the branch doesn't name a task.
 */
export function taskKeyFromBranch(branch: string, orgShortId?: string | null): number | null {
	if (!branch || !orgShortId?.trim()) return null;
	const prefix = escapeRegex(orgShortId.trim());
	const match = branch.match(new RegExp(`(?:^|[/\\-_])${prefix}[-_]?(\\d+)(?!\\d)`, "i"));
	if (!match) return null;
	const taskKey = Number(match[1]);
	return Number.isInteger(taskKey) ? taskKey : null;
}

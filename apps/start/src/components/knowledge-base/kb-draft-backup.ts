import type { NodeJSON } from "prosekit/core";

// A copy of unsaved article draft edits in this browser (SAY-122), so a lost connection or a closed tab doesn't lose
// work. Written on every edit, cleared once the server has the same content. Nothing else in the app keeps
// unsaved editor content locally, so this is new; it only touches localStorage.

export interface KbDraftBackup {
	content: NodeJSON;
	/** The draft revision the edits were made on. If the server has moved past it, restoring is a conflict. */
	baseRevision: number;
}

const key = (articleId: string) => `kb-draft-backup:${articleId}`;

export function readKbDraftBackup(articleId: string): KbDraftBackup | null {
	try {
		const parsed: unknown = JSON.parse(localStorage.getItem(key(articleId)) ?? "null");
		if (!parsed || typeof parsed !== "object") return null;
		const { content, baseRevision } = parsed as Record<string, unknown>;
		if (!content || typeof content !== "object" || typeof baseRevision !== "number") return null;
		return { content: content as NodeJSON, baseRevision };
	} catch {
		return null;
	}
}

export function writeKbDraftBackup(articleId: string, backup: KbDraftBackup) {
	try {
		localStorage.setItem(key(articleId), JSON.stringify(backup));
	} catch {
		// Storage full or blocked: the edits are still saved to the server as usual.
	}
}

export function clearKbDraftBackup(articleId: string) {
	try {
		localStorage.removeItem(key(articleId));
	} catch {
		// Nothing to do.
	}
}

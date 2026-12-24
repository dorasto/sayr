import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { NodeJSON } from "prosekit/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLayoutData } from "@/components/admin/shell/context";
import processUploads from "@/components/prosekit/upload";
import { useDebounceAsync } from "@/hooks/useDebounceAsync";
import { useWSMessageHandler, type WSMessageHandler } from "@/hooks/useWSMessageHandler";
import {
	discardKbArticleDraftAction,
	getKbArticleDraftAction,
	type KbArticleDraft,
	saveKbArticleDraftAction,
	UNREACHABLE_ERROR,
} from "@/lib/fetches/knowledge-base";
import type { ServerEventMessage } from "@/lib/serverEvents";
import { clearKbDraftBackup, readKbDraftBackup, writeKbDraftBackup } from "./kb-draft-backup";
import { useKnowledgeBaseCache, useSseClientId } from "./use-knowledge-base";

/** How long after the last edit the draft saves, matching the task description editor. */
const AUTOSAVE_DELAY = 3000;

export type KbDraftStatus = "loading" | "saved" | "unsaved" | "saving" | "offline" | "conflict" | "error";

/** Someone else's saved draft, kept while the editor decides between theirs and theirs-plus-mine. */
export interface KbDraftConflict {
	content: NodeJSON | null;
	revision: number;
	updatedBy: string | null;
}

const EMPTY_DOC: NodeJSON = { type: "doc", content: [{ type: "paragraph" }] };

const draftKey = (orgId: string, articleId: string) => ["knowledge-base", orgId, "draft", articleId] as const;

/** Replaces media `src`s found in `map` (blob URL -> uploaded URL), so a blob already uploaded isn't sent again. */
function replaceMediaSrc(node: NodeJSON, map: Map<string, string>): NodeJSON {
	const src = node.attrs?.src;
	const next =
		typeof src === "string" && map.has(src) ? { ...node, attrs: { ...node.attrs, src: map.get(src) } } : node;
	if (!Array.isArray(next.content)) return next;
	return { ...next, content: next.content.map((child) => replaceMediaSrc(child, map)) };
}

/** Pairs each blob `src` in `before` with what `processUploads` turned it into in `after` (same tree shape). */
function recordUploads(before: NodeJSON, after: NodeJSON, map: Map<string, string>) {
	const src = before.attrs?.src;
	const uploaded = after.attrs?.src;
	if (typeof src === "string" && src.startsWith("blob:") && typeof uploaded === "string" && uploaded !== src) {
		map.set(src, uploaded);
	}
	before.content?.forEach((child, index) => {
		const match = after.content?.[index];
		if (match) recordUploads(child, match, map);
	});
}

/** Whether a document has any text or media. */
function hasAnyContent(node: NodeJSON | null | undefined): boolean {
	if (!node) return false;
	if (node.type === "text" && typeof node.text === "string" && node.text.trim()) return true;
	if (node.type === "image" || node.type === "video") return true;
	return node.content?.some(hasAnyContent) ?? false;
}

const same = (a: NodeJSON | null | undefined, b: NodeJSON | null | undefined) =>
	JSON.stringify(a) === JSON.stringify(b);

/** The shared draft and published content, cached per article. The draft hook and the details panel share it. */
export function useKbDraftQuery(orgId: string, articleId: string) {
	return useQuery({
		queryKey: draftKey(orgId, articleId),
		queryFn: async () => {
			const result = await getKbArticleDraftAction(orgId, articleId);
			if (!result.success || !result.data) throw new Error(result.error ?? "Couldn't load the draft.");
			return result.data;
		},
		staleTime: 0,
	});
}

/**
 * An article's shared draft (SAY-122): loads it, autosaves edits with a revision check, applies other people's
 * saves live, and keeps unsaved edits in this browser until the server has them.
 *
 * Autosave follows the task description editor (`components/tasks/task/editable-header.tsx`): `useDebounceAsync`,
 * held off while an editor menu is open, saved on blur, `processUploads` before every save. On top of that a save
 * says which revision it was based on; if someone saved since, the server refuses it and `conflict` is set.
 *
 * `editorContent` + `editorVersion` are what the `Editor` is created with: the version changes whenever the content
 * is replaced from outside (load, someone else's save, discard), so the page can key the editor on it.
 */
export function useKbArticleDraft({
	orgId,
	articleId,
	editable,
	mediaVisibility,
}: {
	orgId: string;
	articleId: string;
	editable: boolean;
	/** "internal" when the article or its collection is private, so uploads aren't public files. */
	mediaVisibility: "public" | "internal";
}) {
	const queryClient = useQueryClient();
	const { serverEvents } = useLayoutData();
	const sseClientId = useSseClientId();
	const { setArticles } = useKnowledgeBaseCache(orgId);

	const query = useKbDraftQuery(orgId, articleId);

	const [editorContent, setEditorContent] = useState<NodeJSON | null>(null);
	const [editorVersion, setEditorVersion] = useState(0);
	const [status, setStatus] = useState<KbDraftStatus>("loading");
	const [error, setError] = useState<string | null>(null);
	const [conflict, setConflict] = useState<KbDraftConflict | null>(null);
	const [menuOpen, setMenuOpen] = useState(false);

	// Latest editor content, the revision it's based on, and the last content the server has.
	const contentRef = useRef<NodeJSON | null>(null);
	const revisionRef = useRef(0);
	const savedRef = useRef<NodeJSON | null>(null);
	const uploadsRef = useRef(new Map<string, string>());
	const savingRef = useRef(false);
	const loadedRef = useRef<string | null>(null);

	const isDirty = useCallback(
		() =>
			contentRef.current !== null &&
			!same(replaceMediaSrc(contentRef.current, uploadsRef.current), savedRef.current),
		[]
	);

	/** Replaces what's in the editor (and what counts as saved) with a server draft. */
	const loadServerDraft = useCallback(
		(draft: { content: NodeJSON | null; revision: number }) => {
			const content = draft.content ?? EMPTY_DOC;
			revisionRef.current = draft.revision;
			savedRef.current = draft.content;
			contentRef.current = content;
			setEditorContent(content);
			setEditorVersion((version) => version + 1);
			setConflict(null);
			setError(null);
			setStatus("saved");
			clearKbDraftBackup(articleId);
		},
		[articleId]
	);

	const patchCache = useCallback(
		(patch: Partial<KbArticleDraft>) =>
			queryClient.setQueryData<KbArticleDraft>(draftKey(orgId, articleId), (prev) =>
				prev ? { ...prev, ...patch } : prev
			),
		[queryClient, orgId, articleId]
	);

	// First load of this article: the server draft, or this browser's unsaved edits on top of it.
	useEffect(() => {
		const draft = query.data;
		if (!draft || loadedRef.current === articleId) return;
		loadedRef.current = articleId;
		uploadsRef.current.clear();
		loadServerDraft(draft);
		const backup = readKbDraftBackup(articleId);
		if (!backup || same(backup.content, draft.content)) return;
		// Unsaved edits from before (offline, or the tab closed). Put them back; if someone saved since they were
		// made, ask which to keep instead of saving over them.
		contentRef.current = backup.content;
		setEditorContent(backup.content);
		setEditorVersion((version) => version + 1);
		writeKbDraftBackup(articleId, backup);
		if (backup.baseRevision === draft.revision) {
			setStatus("unsaved");
		} else {
			setConflict({ content: draft.content, revision: draft.revision, updatedBy: draft.updatedBy });
			setStatus("conflict");
		}
	}, [query.data, articleId, loadServerDraft]);

	const save = useCallback(
		async (options?: { keepalive?: boolean }) => {
			if (!editable || savingRef.current || !isDirty()) return;
			savingRef.current = true;
			setStatus("saving");
			try {
				const before = replaceMediaSrc(contentRef.current ?? EMPTY_DOC, uploadsRef.current);
				const content = await processUploads(before, mediaVisibility, orgId, "kb-draft-upload");
				recordUploads(before, content, uploadsRef.current);
				const result = await saveKbArticleDraftAction(
					orgId,
					articleId,
					content,
					revisionRef.current,
					sseClientId,
					options
				);
				if (result.success && result.data && "revision" in result.data && !("content" in result.data)) {
					revisionRef.current = result.data.revision;
					savedRef.current = content;
					patchCache({ content, revision: result.data.revision });
					// The server tells everyone else; this tab updates its own row.
					const draftUpdatedAt = new Date(result.data.updatedAt);
					setArticles((prev) =>
						prev.map((a) =>
							a.id === articleId ? { ...a, draftUpdatedAt, hasUnpublishedChanges: !!a.publishedAt } : a
						)
					);
					setError(null);
					if (isDirty()) {
						// Edited while this save was in flight: save that too.
						setStatus("unsaved");
						resaveRef.current();
					} else {
						setStatus("saved");
						clearKbDraftBackup(articleId);
					}
					return;
				}
				if (result.reason === "conflict" && result.data && "content" in result.data) {
					const theirs = result.data;
					const next = { content: theirs.content, revision: theirs.revision, updatedBy: theirs.updatedBy };
					conflictRef.current = next;
					setConflict(next);
					setStatus("conflict");
					return;
				}
				const offline = result.error === UNREACHABLE_ERROR || !navigator.onLine;
				setError(offline ? null : (result.error ?? "Couldn't save the draft."));
				setStatus(offline ? "offline" : "error");
			} finally {
				savingRef.current = false;
			}
		},
		[editable, isDirty, mediaVisibility, orgId, articleId, sseClientId, patchCache, setArticles]
	);

	const debouncedSave = useDebounceAsync(save, AUTOSAVE_DELAY);
	const resaveRef = useRef(() => {});
	resaveRef.current = () => {
		debouncedSave()?.catch(() => {});
	};

	/** The editor's `onChange`. */
	const onChange = useCallback(
		(doc: NodeJSON) => {
			contentRef.current = doc;
			if (!isDirty()) return;
			writeKbDraftBackup(articleId, {
				content: replaceMediaSrc(doc, uploadsRef.current),
				baseRevision: revisionRef.current,
			});
			setStatus((prev) => (prev === "conflict" ? prev : "unsaved"));
			// Hold off while a slash/mention menu is open, so an in-progress "/tab" or "@jo" isn't saved.
			if (!menuOpen && !conflict) debouncedSave()?.catch(() => {});
		},
		[articleId, isDirty, menuOpen, conflict, debouncedSave]
	);

	// When a menu closes, start a fresh countdown for whatever was typed while it was open.
	useEffect(() => {
		if (menuOpen) debouncedSave.cancel();
		else if (!conflict && isDirty()) debouncedSave()?.catch(() => {});
	}, [menuOpen, conflict, isDirty, debouncedSave]);

	/** Save now instead of waiting out the timer (the editor's `onBlur`). */
	const flush = useCallback(() => {
		debouncedSave.flush();
	}, [debouncedSave]);

	// Back online: save what was kept locally.
	useEffect(() => {
		const retry = () => {
			if (!conflict && isDirty()) void save();
		};
		window.addEventListener("online", retry);
		return () => window.removeEventListener("online", retry);
	}, [conflict, isDirty, save]);

	// Leaving the page: save straight away. Not `debouncedSave.flush()`, because `useDebounceAsync` cancels its timer
	// in its own unmount cleanup, which runs first. If this save doesn't make it, the local backup still has the edits.
	const saveRef = useRef(save);
	saveRef.current = save;
	const conflictRef = useRef(conflict);
	conflictRef.current = conflict;
	useEffect(() => {
		return () => {
			if (!conflictRef.current) void saveRef.current({ keepalive: true });
		};
	}, []);

	// Someone else saved or discarded: show it if there's nothing unsaved here. If there is, the next save hits the
	// revision check and asks what to keep.
	const handlers: WSMessageHandler<ServerEventMessage> = {
		UPDATE_KB_DRAFT: (msg) => {
			if (msg.data.articleId !== articleId) return;
			// The title saves on its own (no new revision), so it's taken whatever the revision says.
			patchCache({ title: msg.data.title });
			if (msg.data.revision <= revisionRef.current) return;
			patchCache({
				content: msg.data.content,
				revision: msg.data.revision,
				updatedBy: msg.data.updatedBy,
			});
			if (!isDirty() && !savingRef.current) loadServerDraft(msg.data);
		},
	};
	const handleMessage = useWSMessageHandler<ServerEventMessage>(handlers, {});
	useEffect(() => {
		if (!serverEvents.event) return;
		serverEvents.event.addEventListener("message", handleMessage);
		return () => {
			serverEvents.event?.removeEventListener("message", handleMessage);
		};
	}, [serverEvents.event, handleMessage]);

	/** Conflict: drop my edits and take the saved draft. */
	const takeTheirs = useCallback(() => {
		if (conflict) loadServerDraft(conflict);
	}, [conflict, loadServerDraft]);

	/** Conflict: save my edits over theirs (they stay in the article's history once published). */
	const keepMine = useCallback(() => {
		if (!conflict) return;
		revisionRef.current = conflict.revision;
		savedRef.current = conflict.content;
		setConflict(null);
		void save();
	}, [conflict, save]);

	/** Puts the draft back to the published version. */
	const discard = useCallback(async () => {
		debouncedSave.cancel();
		const result = await discardKbArticleDraftAction(orgId, articleId, sseClientId);
		if (!result.success || !result.data) {
			setError(result.error ?? "Couldn't discard the draft.");
			return false;
		}
		patchCache({ content: result.data.content, title: result.data.title, revision: result.data.revision });
		setArticles((prev) =>
			prev.map((a) =>
				a.id === articleId ? { ...a, draftUpdatedAt: a.publishedAt, hasUnpublishedChanges: false } : a
			)
		);
		loadServerDraft(result.data);
		return true;
	}, [debouncedSave, orgId, articleId, sseClientId, patchCache, setArticles, loadServerDraft]);

	/**
	 * Saves anything pending, then returns the revision the server has, for publishing. Null when the draft can't be
	 * saved right now (a conflict, offline, or an error), so the caller doesn't publish something it isn't showing.
	 */
	const settle = useCallback(async (): Promise<number | null> => {
		debouncedSave.cancel();
		while (savingRef.current) await new Promise((resolve) => setTimeout(resolve, 50));
		if (isDirty()) await save();
		return conflictRef.current || isDirty() ? null : revisionRef.current;
	}, [debouncedSave, isDirty, save]);

	/** Replaces the editor with a draft the server returned (restoring a version). */
	const replaceWith = useCallback(
		(next: { content: NodeJSON | null; title: string | null; revision: number }) => {
			debouncedSave.cancel();
			patchCache({ content: next.content, title: next.title, revision: next.revision });
			loadServerDraft(next);
		},
		[debouncedSave, patchCache, loadServerDraft]
	);

	/** Records a title change waiting to be published (null when it's the live title), after the server took it. */
	const setPendingTitle = useCallback((title: string | null) => patchCache({ title }), [patchCache]);

	const hasContent = useCallback(() => hasAnyContent(contentRef.current), []);
	const currentContent = useCallback(
		() => (contentRef.current ? replaceMediaSrc(contentRef.current, uploadsRef.current) : null),
		[]
	);

	return {
		draft: query.data ?? null,
		isLoading: query.isLoading,
		loadError: query.isError ? "Couldn't load the draft." : null,
		editorContent,
		editorVersion,
		status,
		error,
		conflict,
		onChange,
		onMenuOpenChange: setMenuOpen,
		flush,
		takeTheirs,
		keepMine,
		discard,
		settle,
		replaceWith,
		setPendingTitle,
		/** Refetches the draft and the published content (after a publish). Doesn't touch the editor. */
		refresh: query.refetch,
		/** True while there's content here the server doesn't have yet. */
		isDirty,
		/** Whether the editor has any text or media (saved or not). */
		hasContent,
		/** What's in the editor right now, saved or not (for showing changes against the live version). */
		currentContent,
	};
}

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { useLayoutData } from "@/components/admin/shell/context";
import { useWSMessageHandler, type WSMessageHandler } from "@/hooks/useWSMessageHandler";
import {
	getKbArticleFeedbackAction,
	getKbArticleHistoryAction,
	getKbArticleVersionAction,
} from "@/lib/fetches/knowledge-base";
import type { ServerEventMessage } from "@/lib/serverEvents";

/** One side of a comparison: the saved draft, the published article, or a published version number. */
export type ArticleSide = "draft" | "published" | number;

/** What the article page's main area shows (SAY-123, SAY-124). */
export type ArticleView =
	| { kind: "draft" }
	| { kind: "published" }
	| { kind: "version"; version: number }
	| { kind: "compare"; from: ArticleSide; to: ArticleSide };

const DRAFT_VIEW: ArticleView = { kind: "draft" };

/** Page actions the panel tabs need; the draft lives on the page. */
export interface ArticleViewActions {
	/** Copies a published version into the draft. Null when the viewer can't edit the draft. */
	restoreVersion: ((version: number) => Promise<boolean>) | null;
	/** Whether the draft has edits that aren't published yet (restoring replaces them). */
	hasUnpublishedEdits: boolean;
}

interface ArticleViewContextValue extends ArticleViewActions {
	view: ArticleView;
	setView: (view: ArticleView) => void;
}

const ArticleViewContext = createContext<ArticleViewContextValue | undefined>(undefined);

/**
 * Which version of the article the page shows. Lives above `Page` so the History tab (rendered in the panel) can
 * switch the main area. Resets to the draft when the article changes.
 */
export function ArticleViewProvider({
	articleId,
	actions,
	children,
}: {
	articleId: string;
	actions: ArticleViewActions;
	children: ReactNode;
}) {
	const [view, setView] = useState<ArticleView>(DRAFT_VIEW);
	useEffect(() => {
		if (articleId) setView(DRAFT_VIEW);
	}, [articleId]);
	const { restoreVersion, hasUnpublishedEdits } = actions;
	const value = useMemo(
		() => ({ view, setView, restoreVersion, hasUnpublishedEdits }),
		[view, restoreVersion, hasUnpublishedEdits]
	);
	return <ArticleViewContext.Provider value={value}>{children}</ArticleViewContext.Provider>;
}

export function useArticleView() {
	const context = useContext(ArticleViewContext);
	if (context === undefined) throw new Error("useArticleView must be used within ArticleViewProvider");
	return context;
}

const kbKey = (orgId: string, kind: string, articleId: string, ...rest: (string | number)[]) =>
	["knowledge-base", orgId, kind, articleId, ...rest] as const;

async function unwrap<T>(promise: Promise<{ success: boolean; data?: T; error?: string }>, fallback: string) {
	const result = await promise;
	if (!result.success || result.data === undefined) throw new Error(result.error ?? fallback);
	return result.data;
}

/**
 * Published versions and detail changes. `changeKey` is anything that changes when the article does (its updated
 * time, published version, tags), so the history refetches when someone else edits it.
 */
export function useKbArticleHistory(orgId: string, articleId: string, changeKey: string) {
	const query = useQuery({
		queryKey: kbKey(orgId, "history", articleId),
		queryFn: () => unwrap(getKbArticleHistoryAction(orgId, articleId), "Couldn't load the history."),
	});
	const { refetch } = query;
	useEffect(() => {
		if (changeKey) void refetch();
	}, [changeKey, refetch]);
	return query;
}

/** One published version's content. Versions never change, so it's fetched once. */
export function useKbArticleVersion(orgId: string, articleId: string, version: number | null) {
	return useQuery({
		queryKey: kbKey(orgId, "version", articleId, version ?? 0),
		queryFn: () => unwrap(getKbArticleVersionAction(orgId, articleId, version ?? 0), "Couldn't load this version."),
		enabled: version !== null,
		staleTime: Number.POSITIVE_INFINITY,
	});
}

/** Readers' votes and messages, refetched when moderators remove one or the vote counts change. */
export function useKbArticleFeedback(orgId: string, articleId: string, votesKey: string) {
	const queryClient = useQueryClient();
	const { serverEvents } = useLayoutData();
	const queryKey = kbKey(orgId, "feedback", articleId);
	const query = useQuery({
		queryKey,
		queryFn: () => unwrap(getKbArticleFeedbackAction(orgId, articleId), "Couldn't load the feedback."),
	});
	const { refetch } = query;
	useEffect(() => {
		if (votesKey) void refetch();
	}, [votesKey, refetch]);

	const handlers: WSMessageHandler<ServerEventMessage> = {
		UPDATE_KB_FEEDBACK: (msg) => {
			if (msg.data.articleId === articleId) void queryClient.invalidateQueries({ queryKey });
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

	return { ...query, queryKey };
}

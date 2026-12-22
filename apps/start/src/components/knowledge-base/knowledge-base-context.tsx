import type { KbAdminArticle, schema } from "@repo/database";
import { headlessToast } from "@repo/ui/components/headless-toast";
import { createContext, type ReactNode, useCallback, useContext, useMemo } from "react";
import { useLayoutOrganization } from "@/contexts/ContextOrg";
import {
	createKbArticleAction,
	createKbCollectionAction,
	deleteKbArticleAction,
	deleteKbCollectionAction,
	discardKbArticleAction,
	type KbResult,
	moveKbCollectionArticlesAction,
	reorderKbArticlesAction,
	reorderKbCollectionsAction,
	setKbArticleTagsAction,
	updateKbArticleAction,
	updateKbCollectionAction,
} from "@/lib/fetches/knowledge-base";
import {
	type ArticleItem,
	buildArticleItems,
	moveArticleInCollection,
	upsertArticles,
} from "./board/article-board-model";
import { useKnowledgeBase, useKnowledgeBaseAccess, useSseClientId } from "./use-knowledge-base";

type Visibility = "public" | "private";

/**
 * Runs a knowledge base write with a toast. Failures show the server's own message (permission, plan limit,
 * "move the articles first"…) rather than a generic one. Returns the result's data, or null on failure.
 */
async function runKbAction<T>(
	id: string,
	labels: { loading: string; success: string; error: string },
	fn: () => Promise<KbResult<T>>
): Promise<{ ok: true; data: T | undefined } | { ok: false; reason?: string }> {
	headlessToast.loading({ id, title: labels.loading });
	const result = await fn();
	if (result.success) {
		headlessToast.success({ id, title: labels.success });
		return { ok: true, data: result.data };
	}
	headlessToast.error({ id, title: labels.error, description: result.error });
	return { ok: false, reason: result.reason };
}

function useKnowledgeBaseValue() {
	const { organization } = useLayoutOrganization();
	const orgId = organization.id;
	const kb = useKnowledgeBase();
	const sseClientId = useSseClientId();
	const { setCollections, setArticles } = kb;

	const collections = useMemo(() => kb.data?.collections ?? [], [kb.data?.collections]);
	const articles = useMemo(() => kb.data?.articles ?? [], [kb.data?.articles]);
	const items = useMemo(() => buildArticleItems(articles, collections), [articles, collections]);
	const usage = useMemo(
		() => ({ collections: collections.length, articles: articles.length }),
		[collections.length, articles.length]
	);
	const access = useKnowledgeBaseAccess(usage);

	const upsertArticle = useCallback(
		(article: KbAdminArticle | undefined) => {
			if (article) setArticles((prev) => upsertArticles(prev, [article]));
		},
		[setArticles]
	);

	const actions = useMemo(
		() => ({
			createCollection: async (input: { name: string; description?: string; visible: Visibility }) => {
				const result = await runKbAction(
					"kb-collection-create",
					{ loading: "Creating collection…", success: "Collection created", error: "Couldn't create collection" },
					() => createKbCollectionAction(orgId, input, sseClientId)
				);
				if (result.ok && result.data) {
					const created = result.data;
					setCollections((prev) => (prev.some((c) => c.id === created.id) ? prev : [...prev, created]));
				}
				return result.ok ? (result.data ?? null) : null;
			},
			updateCollection: async (
				collectionId: string,
				patch: { name?: string; slug?: string; description?: string; visible?: Visibility }
			) => {
				const result = await runKbAction(
					`kb-collection-update-${collectionId}`,
					{ loading: "Saving collection…", success: "Collection saved", error: "Couldn't save collection" },
					() => updateKbCollectionAction(orgId, collectionId, patch, sseClientId)
				);
				if (result.ok && result.data) {
					const updated = result.data;
					setCollections((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
				}
				return result.ok;
			},
			reorderCollections: async (ids: string[]) => {
				const before = collections;
				const position = new Map(ids.map((id, index) => [id, index]));
				setCollections((prev) =>
					[...prev]
						.map((c) => ({ ...c, position: position.get(c.id) ?? c.position }))
						.sort((a, b) => a.position - b.position)
				);
				const result = await reorderKbCollectionsAction(orgId, ids, sseClientId);
				if (!result.success) {
					setCollections(() => before);
					headlessToast.error({
						id: "kb-collection-reorder",
						title: "Couldn't reorder",
						description: result.error,
					});
				}
			},
			moveCollectionArticles: async (fromId: string, toId: string) => {
				const result = await runKbAction(
					`kb-collection-move-${fromId}`,
					{ loading: "Moving articles…", success: "Articles moved", error: "Couldn't move articles" },
					() => moveKbCollectionArticlesAction(orgId, fromId, toId, sseClientId)
				);
				if (result.ok) {
					// The server broadcasts the moved rows to other tabs; this tab updates its own copy.
					setArticles((prev) => prev.map((a) => (a.collectionId === fromId ? { ...a, collectionId: toId } : a)));
				}
				return result.ok;
			},
			deleteCollection: async (collectionId: string) => {
				const result = await runKbAction(
					`kb-collection-delete-${collectionId}`,
					{ loading: "Deleting collection…", success: "Collection deleted", error: "Couldn't delete collection" },
					() => deleteKbCollectionAction(orgId, collectionId, sseClientId)
				);
				if (result.ok) setCollections((prev) => prev.filter((c) => c.id !== collectionId));
				return result.ok;
			},
			// No loading/success toast: "New article" just opens the new article, so only a failure needs saying.
			createArticle: async (input: { collectionId: string; title?: string; visible: Visibility }) => {
				const result = await createKbArticleAction(orgId, input, sseClientId);
				if (!result.success || !result.data) {
					headlessToast.error({ title: "Couldn't create article", description: result.error });
					return null;
				}
				upsertArticle(result.data);
				return result.data;
			},
			/** Replaces an article's tags. Optimistic: the chips change at once and roll back if the save fails. */
			setArticleTags: async (articleId: string, tagIds: string[]) => {
				const before = articles.find((a) => a.id === articleId);
				const byId = new Map(kb.data?.tags.map((t) => [t.id, t]) ?? []);
				setArticles((prev) =>
					prev.map((a) =>
						a.id === articleId
							? {
									...a,
									tags: tagIds.flatMap((id) => {
										const tag = byId.get(id);
										return tag
											? [{ id: tag.id, name: tag.name, color: tag.color, visible: tag.visible }]
											: [];
									}),
								}
							: a
					)
				);
				const result = await setKbArticleTagsAction(orgId, articleId, tagIds, sseClientId);
				if (!result.success || !result.data) {
					if (before) setArticles((prev) => prev.map((a) => (a.id === articleId ? before : a)));
					headlessToast.error({ title: "Couldn't update tags", description: result.error });
					return false;
				}
				upsertArticle(result.data);
				return true;
			},
			/** Silently removes the article if it's still blank and yours (see `discardKbArticleAction`). */
			discardArticle: async (articleId: string) => {
				const result = await discardKbArticleAction(orgId, articleId, sseClientId);
				if (result.success && result.data?.discarded) {
					setArticles((prev) => prev.filter((a) => a.id !== articleId));
				}
			},
			updateArticle: async (
				articleId: string,
				patch: { title?: string; slug?: string; visible?: Visibility; collectionId?: string }
			) => {
				const result = await runKbAction(
					`kb-article-update-${articleId}`,
					{ loading: "Saving article…", success: "Article saved", error: "Couldn't save article" },
					() => updateKbArticleAction(orgId, articleId, patch, sseClientId)
				);
				if (result.ok) upsertArticle(result.data);
				return result.ok;
			},
			moveArticle: async (articleId: string, direction: "up" | "down") => {
				const move = moveArticleInCollection(articles, articleId, direction);
				if (!move) return;
				const before = articles;
				const position = new Map(move.ids.map((id, index) => [id, index]));
				setArticles((prev) =>
					prev.map((a) => (position.has(a.id) ? { ...a, position: position.get(a.id) ?? 0 } : a))
				);
				const result = await reorderKbArticlesAction(orgId, move.collectionId, move.ids, sseClientId);
				if (!result.success) {
					setArticles(() => before);
					headlessToast.error({ id: "kb-article-reorder", title: "Couldn't reorder", description: result.error });
				}
			},
			deleteArticle: async (articleId: string) => {
				const result = await runKbAction(
					`kb-article-delete-${articleId}`,
					{ loading: "Deleting article…", success: "Article deleted", error: "Couldn't delete article" },
					() => deleteKbArticleAction(orgId, articleId, sseClientId)
				);
				if (result.ok) setArticles((prev) => prev.filter((a) => a.id !== articleId));
				return result.ok;
			},
		}),
		[orgId, sseClientId, collections, articles, kb.data?.tags, setCollections, setArticles, upsertArticle]
	);

	return {
		organization,
		isLoading: kb.isLoading,
		isError: kb.isError,
		retry: kb.retry,
		collections,
		articles,
		items,
		tags: kb.data?.tags ?? ([] as schema.kbTagType[]),
		access,
		actions,
	};
}

export type KnowledgeBaseContextValue = ReturnType<typeof useKnowledgeBaseValue>;

const KnowledgeBaseContext = createContext<KnowledgeBaseContextValue | undefined>(undefined);

/** Knowledge base data, access and actions for everything under the admin knowledge base pages. */
export function KnowledgeBaseProvider({ children }: { children: ReactNode }) {
	const value = useKnowledgeBaseValue();
	return <KnowledgeBaseContext.Provider value={value}>{children}</KnowledgeBaseContext.Provider>;
}

export function useKnowledgeBaseContext(): KnowledgeBaseContextValue {
	const context = useContext(KnowledgeBaseContext);
	if (context === undefined) {
		throw new Error("useKnowledgeBaseContext must be used within KnowledgeBaseProvider");
	}
	return context;
}

export type { ArticleItem };

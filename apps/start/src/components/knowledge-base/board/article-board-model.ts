import type { KbAdminArticle, schema } from "@repo/database";
import type { BoardDragMutation } from "../../board/core/entity";
import type { BoardSortField, TaskSortDirection } from "../../board/filter/sort-config";

// The knowledge base article entity's pure half (status, collection drop, filter values, sort, ordering), split
// out of article-board-entity.tsx so vitest can cover it — relative / type-only imports only (no `@/`, no JSX).

export type KbCollection = schema.kbCollectionType;
export type KbVisibility = KbCollection["visible"];

/** An article on the board: the admin list row plus its collection (joined client-side). */
export type ArticleItem = KbAdminArticle & {
	collection: Pick<KbCollection, "id" | "name" | "visible" | "position"> | null;
};

/** Draft = never published (or unpublished since). Published articles may have unpublished changes on top. */
export type ArticleStatus = "draft" | "published";
export const ARTICLE_STATUS_ORDER: readonly ArticleStatus[] = ["draft", "published"];

/** Registry id of the status grouping (the fallback id every registry must have). */
export const ARTICLE_STATUS_GROUPING_ID = "status";
export const ARTICLE_COLLECTION_GROUPING_ID = "collection";

export function getArticleStatus(article: Pick<ArticleItem, "publishedAt">): ArticleStatus {
	return article.publishedAt ? "published" : "draft";
}

/** When the article last changed: its details or its draft, whichever is later. */
export function getArticleUpdatedAt(article: Pick<ArticleItem, "updatedAt" | "draftUpdatedAt">): Date | string | null {
	const details = article.updatedAt ? new Date(article.updatedAt).getTime() : 0;
	const draft = article.draftUpdatedAt ? new Date(article.draftUpdatedAt).getTime() : 0;
	if (!details && !draft) return null;
	return draft > details ? article.draftUpdatedAt : article.updatedAt;
}

/** Whether readers can see the article: published, public, and in a public collection. */
export function isArticleLive(article: Pick<ArticleItem, "publishedAt" | "visible" | "collection">): boolean {
	return !!article.publishedAt && article.visible === "public" && article.collection?.visible === "public";
}

/** Joins each article to its collection; articles are ordered by collection position, then their own position. */
export function buildArticleItems(
	articles: readonly KbAdminArticle[],
	collections: readonly KbCollection[]
): ArticleItem[] {
	const byId = new Map(collections.map((c) => [c.id, c]));
	const collectionOrder = new Map(collections.map((c) => [c.id, c.position]));
	return articles
		.map((article): ArticleItem => {
			const collection = byId.get(article.collectionId);
			return {
				...article,
				collection: collection
					? {
							id: collection.id,
							name: collection.name,
							visible: collection.visible,
							position: collection.position,
						}
					: null,
			};
		})
		.sort(
			(a, b) =>
				(collectionOrder.get(a.collectionId) ?? Number.MAX_SAFE_INTEGER) -
					(collectionOrder.get(b.collectionId) ?? Number.MAX_SAFE_INTEGER) || a.position - b.position
		);
}

/** The collection an article dropped on column `columnId` moves to, or null (same collection / not a collection). */
export function resolveArticleDrop(mutation: BoardDragMutation<ArticleItem>): { collectionId: string } | null {
	if (mutation.grouping !== ARTICLE_COLLECTION_GROUPING_ID) return null;
	if (!mutation.groupId || mutation.groupId === mutation.item.collectionId) return null;
	return { collectionId: mutation.groupId };
}

/** An article's raw value(s) for a filter field (see the article entity's filter fields). */
export function extractArticleFieldValue(article: ArticleItem, field: string): unknown {
	switch (field) {
		case "status":
			return getArticleStatus(article);
		case "collection":
			return article.collectionId;
		case "tag":
			return article.tags.map((tag) => tag.id);
		case "visibility":
			return article.visible;
		case "author":
			return article.authorId || null;
		case "updated_at":
			return getArticleUpdatedAt(article);
		case "created_at":
			return article.createdAt;
		case "title":
			return article.title || "";
		default:
			return null;
	}
}

function time(value: Date | string | null | undefined): number | null {
	return value ? new Date(value).getTime() : null;
}

/** Missing dates (never published) sort last in either direction. */
function compareOptionalDates(a: Date | string | null | undefined, b: Date | string | null | undefined, dir: number) {
	const left = time(a);
	const right = time(b);
	if (left === null && right === null) return 0;
	if (left === null) return 1;
	if (right === null) return -1;
	return dir * (left - right);
}

/** A sorted copy of `articles`; the manual order (`articles` itself) for "none" or another entity's field. */
export function sortArticles(
	articles: readonly ArticleItem[],
	sortBy: BoardSortField,
	direction: TaskSortDirection
): readonly ArticleItem[] {
	const dir = direction === "desc" ? -1 : 1;
	switch (sortBy) {
		case "title":
			return [...articles].sort((a, b) => dir * a.title.localeCompare(b.title));
		case "updatedAt":
			return [...articles].sort((a, b) => compareOptionalDates(getArticleUpdatedAt(a), getArticleUpdatedAt(b), dir));
		case "publishedAt":
			return [...articles].sort((a, b) => compareOptionalDates(a.publishedAt, b.publishedAt, dir));
		default:
			return articles;
	}
}

/**
 * The new id order of `collectionId`'s articles after moving `articleId` one step up or down, or null when it
 * can't move that way.
 */
export function moveArticleInCollection(
	articles: readonly Pick<ArticleItem, "id" | "collectionId" | "position">[],
	articleId: string,
	direction: "up" | "down"
): { collectionId: string; ids: string[] } | null {
	const article = articles.find((a) => a.id === articleId);
	if (!article) return null;
	const siblings = articles
		.filter((a) => a.collectionId === article.collectionId)
		.sort((a, b) => a.position - b.position)
		.map((a) => a.id);
	const from = siblings.indexOf(articleId);
	const to = direction === "up" ? from - 1 : from + 1;
	if (to < 0 || to >= siblings.length) return null;
	[siblings[from], siblings[to]] = [siblings[to] as string, siblings[from] as string];
	return { collectionId: article.collectionId, ids: siblings };
}

/**
 * Articles whose public visibility would change if `collection` were set to `next`: making a collection private
 * takes its live articles off the public page; making it public puts its published public articles on it.
 */
export function articlesAffectedByCollectionVisibility(
	articles: readonly ArticleItem[],
	collectionId: string,
	next: KbVisibility
): ArticleItem[] {
	return articles
		.filter(
			(article) => article.collectionId === collectionId && !!article.publishedAt && article.visible === "public"
		)
		.filter((article) => (next === "private" ? isArticleLive(article) : !isArticleLive(article)));
}

/** Upserts admin rows from an `UPDATE_KB_ARTICLES` event into the list. */
export function upsertArticles(prev: readonly KbAdminArticle[], incoming: readonly KbAdminArticle[]): KbAdminArticle[] {
	const byId = new Map(incoming.map((article) => [article.id, article]));
	const next = prev.map((article) => byId.get(article.id) ?? article);
	for (const article of incoming) if (!prev.some((p) => p.id === article.id)) next.push(article);
	return next;
}

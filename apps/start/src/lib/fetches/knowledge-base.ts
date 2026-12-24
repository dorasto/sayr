import type { KbAdminArticle, KbArticleDraftView, KbArticleFeedbackItem, schema } from "@repo/database";
import type { NodeJSON } from "prosekit/core";

const API_URL = import.meta.env.VITE_APP_ENV === "development" ? "/backend-api/internal" : "/api/internal";
const BASE = `${API_URL}/v1/admin/knowledge-base`;

type Visibility = "public" | "private";

/** A route's JSON reply. `reason` is set on plan-limit denials (see `checkKbWrite` in @repo/edition). */
export type KbResult<T = undefined> = { success: boolean; data?: T; error?: string; reason?: string };

export interface KbAdminData {
	collections: schema.kbCollectionType[];
	articles: KbAdminArticle[];
	tags: schema.kbTagType[];
}

/** The error `request` returns when the server couldn't be reached (offline, or the request didn't go out). */
export const UNREACHABLE_ERROR = "Couldn't reach the server.";

async function request<T>(
	method: string,
	path: string,
	body?: Record<string, unknown>,
	options?: { keepalive?: boolean }
): Promise<KbResult<T>> {
	try {
		const response = await fetch(`${BASE}${path}`, {
			method,
			body: body ? JSON.stringify(body) : undefined,
			headers: body ? { "Content-Type": "application/json" } : undefined,
			credentials: "include",
			keepalive: options?.keepalive,
		});
		const result: KbResult<T> = await response.json();
		if (!result.success) console.error(`Knowledge base request failed: ${method} ${path}`, { error: result.error });
		return result;
	} catch (error) {
		console.error(`Knowledge base request failed: ${method} ${path}`, { error });
		return { success: false, error: UNREACHABLE_ERROR };
	}
}

/** Collections, articles (no content) and tags for the admin knowledge base page. */
export function getKnowledgeBaseAction(orgId: string) {
	// No trailing slash: Hono matches the sub-app root as `/knowledge-base`, not `/knowledge-base/`.
	return request<KbAdminData>("GET", `?org_id=${encodeURIComponent(orgId)}`);
}

/** The article an old slug currently redirects to, or null (SAY-125). */
export function getKbArticleSlugRedirectAction(orgId: string, slug: string) {
	return request<{ id: string; title: string } | null>(
		"GET",
		`/article/slug-redirect?org_id=${encodeURIComponent(orgId)}&slug=${encodeURIComponent(slug)}`
	);
}

export function getKbArticleAction(orgId: string, articleId: string) {
	return request<KbAdminArticle>(
		"GET",
		`/article/${encodeURIComponent(articleId)}?org_id=${encodeURIComponent(orgId)}`
	);
}

export function createKbCollectionAction(
	orgId: string,
	data: { name: string; description?: string; visible: Visibility },
	sseClientId: string
) {
	return request<schema.kbCollectionType>("POST", "/collection/create", { org_id: orgId, sseClientId, ...data });
}

export function updateKbCollectionAction(
	orgId: string,
	collectionId: string,
	data: { name?: string; slug?: string; description?: string; visible?: Visibility },
	sseClientId: string
) {
	return request<schema.kbCollectionType>("PATCH", "/collection/update", {
		org_id: orgId,
		sseClientId,
		collection_id: collectionId,
		...data,
	});
}

export function reorderKbCollectionsAction(orgId: string, ids: string[], sseClientId: string) {
	return request("POST", "/collection/reorder", { org_id: orgId, sseClientId, ids });
}

export function moveKbCollectionArticlesAction(orgId: string, fromId: string, toId: string, sseClientId: string) {
	return request<{ moved: number }>("POST", "/collection/move-articles", {
		org_id: orgId,
		sseClientId,
		from_collection_id: fromId,
		to_collection_id: toId,
	});
}

export function deleteKbCollectionAction(orgId: string, collectionId: string, sseClientId: string) {
	return request("DELETE", "/collection/delete", { org_id: orgId, sseClientId, collection_id: collectionId });
}

export function createKbArticleAction(
	orgId: string,
	data: { collectionId: string; title?: string; visible: Visibility },
	sseClientId: string
) {
	return request<KbAdminArticle>("POST", "/article/create", {
		org_id: orgId,
		sseClientId,
		collection_id: data.collectionId,
		title: data.title ?? "",
		visible: data.visible,
	});
}

export function updateKbArticleAction(
	orgId: string,
	articleId: string,
	data: { title?: string; slug?: string; visible?: Visibility; collectionId?: string },
	sseClientId: string
) {
	return request<KbAdminArticle>("PATCH", "/article/update", {
		org_id: orgId,
		sseClientId,
		article_id: articleId,
		title: data.title,
		slug: data.slug,
		visible: data.visible,
		collection_id: data.collectionId,
	});
}

export function reorderKbArticlesAction(orgId: string, collectionId: string, ids: string[], sseClientId: string) {
	return request("POST", "/article/reorder", { org_id: orgId, sseClientId, collection_id: collectionId, ids });
}

export function deleteKbArticleAction(orgId: string, articleId: string, sseClientId: string) {
	return request("DELETE", "/article/delete", { org_id: orgId, sseClientId, article_id: articleId });
}

/**
 * Deletes the article if the current user created it and left it blank (no title, no content, never published).
 * `keepalive` so it still goes out when the tab is closing.
 */
export function discardKbArticleAction(orgId: string, articleId: string, sseClientId: string) {
	return request<{ discarded: boolean }>(
		"POST",
		"/article/discard",
		{ org_id: orgId, sseClientId, article_id: articleId },
		{ keepalive: true }
	);
}

// ─── Tags (SAY-121) ──────────────────────────────────────────────────────────

export type KbTagInput = { name: string; color: string; visible: Visibility };

export function createKbTagAction(orgId: string, data: KbTagInput, sseClientId: string) {
	return request<{ tag: schema.kbTagType; tags: schema.kbTagType[] }>("POST", "/tag/create", {
		org_id: orgId,
		sseClientId,
		...data,
	});
}

export function updateKbTagAction(orgId: string, tagId: string, data: Partial<KbTagInput>, sseClientId: string) {
	return request<{ tag: schema.kbTagType; tags: schema.kbTagType[] }>("PATCH", "/tag/update", {
		org_id: orgId,
		sseClientId,
		tag_id: tagId,
		...data,
	});
}

export function deleteKbTagAction(orgId: string, tagId: string, sseClientId: string) {
	return request<{ tags: schema.kbTagType[]; articleIds: string[] }>("DELETE", "/tag/delete", {
		org_id: orgId,
		sseClientId,
		tag_id: tagId,
	});
}

export function setKbArticleTagsAction(orgId: string, articleId: string, tagIds: string[], sseClientId: string) {
	return request<KbAdminArticle>("POST", "/article/tags", {
		org_id: orgId,
		sseClientId,
		article_id: articleId,
		tag_ids: tagIds,
	});
}

// ─── Drafts (SAY-122) ────────────────────────────────────────────────────────

/** The shared draft plus the published content, from `GET /article/:id/draft` (`getKbArticleDraft`). */
export type KbArticleDraft = KbArticleDraftView;

export function getKbArticleDraftAction(orgId: string, articleId: string) {
	return request<KbArticleDraft>(
		"GET",
		`/article/${encodeURIComponent(articleId)}/draft?org_id=${encodeURIComponent(orgId)}`
	);
}

/**
 * Saves the draft if nobody else saved since `baseRevision`. On a conflict the reply has `reason: "conflict"` and
 * `data` is their draft. `keepalive` so a save started while the tab closes still goes out.
 */
export function saveKbArticleDraftAction(
	orgId: string,
	articleId: string,
	content: NodeJSON,
	baseRevision: number,
	sseClientId: string,
	options?: { keepalive?: boolean }
) {
	return request<{ revision: number; updatedAt: string } | KbArticleDraft>(
		"POST",
		"/article/draft/save",
		{ org_id: orgId, sseClientId, article_id: articleId, content, base_revision: baseRevision },
		options
	);
}

/** Puts the draft back to the published content. */
export function discardKbArticleDraftAction(orgId: string, articleId: string, sseClientId: string) {
	return request<{ content: NodeJSON; title: string | null; revision: number }>("POST", "/article/draft/discard", {
		org_id: orgId,
		sseClientId,
		article_id: articleId,
	});
}

/**
 * Says which article's draft this tab has open (null on leaving). Replies with who has it open now. `seq` must go up
 * with every call from the tab, so the server can drop one that arrives out of order.
 */
export function setKbArticlePresenceAction(
	orgId: string,
	articleId: string | null,
	sseClientId: string,
	seq: number,
	options?: { keepalive?: boolean }
) {
	return request<{ userIds: string[] }>(
		"POST",
		"/article/presence",
		{ org_id: orgId, sseClientId, article_id: articleId, seq },
		options
	);
}

// ─── Publishing (SAY-123) ────────────────────────────────────────────────────

/** Publishes the draft at `revision`. A 409 (`reason: "conflict"`) means the draft was saved since. */
export function publishKbArticleAction(orgId: string, articleId: string, revision: number, sseClientId: string) {
	return request<KbAdminArticle>("POST", "/article/publish", {
		org_id: orgId,
		sseClientId,
		article_id: articleId,
		revision,
	});
}

export function unpublishKbArticleAction(orgId: string, articleId: string, sseClientId: string) {
	return request<KbAdminArticle>("POST", "/article/unpublish", { org_id: orgId, sseClientId, article_id: articleId });
}

// ─── History (SAY-124) ───────────────────────────────────────────────────────

export type KbArticleVersionSummary = Omit<schema.kbArticleVersionType, "content">;

export interface KbArticleHistory {
	versions: KbArticleVersionSummary[];
	changes: schema.kbArticleChangeType[];
}

export function getKbArticleHistoryAction(orgId: string, articleId: string) {
	return request<KbArticleHistory>(
		"GET",
		`/article/${encodeURIComponent(articleId)}/history?org_id=${encodeURIComponent(orgId)}`
	);
}

export function getKbArticleVersionAction(orgId: string, articleId: string, version: number) {
	return request<schema.kbArticleVersionType>(
		"GET",
		`/article/${encodeURIComponent(articleId)}/version/${version}?org_id=${encodeURIComponent(orgId)}`
	);
}

/** Copies a published version into the draft. */
export function restoreKbArticleVersionAction(orgId: string, articleId: string, version: number, sseClientId: string) {
	return request<{ content: NodeJSON; title: string | null; revision: number; article: KbAdminArticle | null }>(
		"POST",
		"/article/restore",
		{
			org_id: orgId,
			sseClientId,
			article_id: articleId,
			version,
		}
	);
}

// ─── Feedback (SAY-128) ──────────────────────────────────────────────────────

export function getKbArticleFeedbackAction(orgId: string, articleId: string) {
	return request<KbArticleFeedbackItem[]>(
		"GET",
		`/article/${encodeURIComponent(articleId)}/feedback?org_id=${encodeURIComponent(orgId)}`
	);
}

export function deleteKbFeedbackAction(orgId: string, feedbackId: string, sseClientId: string) {
	return request("DELETE", "/feedback/delete", { org_id: orgId, sseClientId, feedback_id: feedbackId });
}

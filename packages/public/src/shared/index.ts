import type { ReleaseStatus } from "../types";

/* =======================
 * Shared params & helpers
 * ======================= */

export type Order = "asc" | "desc";

export interface PaginationParams {
    page?: number;
    limit?: number;
}

export interface OrderedPaginationParams extends PaginationParams {
    order?: Order;
}

export function buildPaginationParams(
    params?: OrderedPaginationParams
): URLSearchParams {
    return new URLSearchParams({
        order: params?.order ?? "desc",
        limit: String(params?.limit ?? 5),
        page: String(params?.page ?? 1)
    });
}

/**
 * Query for `org.release.list`.
 *
 * @since v1.1.0
 */
export interface ReleaseListParams extends PaginationParams {
    /** One status, several, or `"all"` (default). */
    status?: ReleaseStatus | readonly ReleaseStatus[] | "all";
    /**
     * Sort by release date (`releasedAt`, else `targetDate`, else `createdAt`).
     * Omitted: the API's per-status default (upcoming by target date; newest first for `"released"`).
     */
    order?: Order;
}

/** Only the given fields are sent, so the API defaults apply (`limit` 10, max 50; `page` 1; `status` all). */
export function buildReleaseListParams(params?: ReleaseListParams): URLSearchParams {
    const q = new URLSearchParams();
    if (params?.status && params.status.length > 0) {
        q.set("status", typeof params.status === "string" ? params.status : params.status.join(","));
    }
    if (params?.order) q.set("order", params.order);
    if (params?.limit != null) q.set("limit", String(params.limit));
    if (params?.page != null) q.set("page", String(params.page));
    return q;
}
/**
 * Query for `org.kb.articles`.
 *
 * @since v1.3.0
 */
export interface KbArticleListParams extends PaginationParams {
    /** Only articles in this collection (its slug). */
    collection?: string;
    /** Only articles with this tag (its ID). */
    tag?: string;
}

/**
 * Query for `org.kb.search`.
 *
 * @since v1.3.0
 */
export interface KbSearchParams {
    /** Only search this collection (its slug). */
    collection?: string;
    /** Only search articles with this tag (its ID). */
    tag?: string;
    /** Most results (default 10, max 50). */
    limit?: number;
}

/** Only the given fields are sent, so the API defaults apply (`limit` 20, max 50; `page` 1). @since v1.3.0 */
export function buildKbArticleListParams(params?: KbArticleListParams): URLSearchParams {
    const q = new URLSearchParams();
    if (params?.collection) q.set("collection", params.collection);
    if (params?.tag) q.set("tag", params.tag);
    if (params?.limit != null) q.set("limit", String(params.limit));
    if (params?.page != null) q.set("page", String(params.page));
    return q;
}

/** The search text plus only the given fields. @since v1.3.0 */
export function buildKbSearchParams(query: string, params?: KbSearchParams): URLSearchParams {
    const q = new URLSearchParams({ q: query });
    if (params?.collection) q.set("collection", params.collection);
    if (params?.tag) q.set("tag", params.tag);
    if (params?.limit != null) q.set("limit", String(params.limit));
    return q;
}

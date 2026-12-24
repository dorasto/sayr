import type {
    ApiSuccess,
    KbArticle,
    KbArticleSummary,
    KbCollection,
    KbSearchHit,
    KbTagWithCount,
    Pagination,
} from "../../../types";
import { type ApiResult, request, type RequestOptions } from "../../../client";
import {
    buildKbArticleListParams,
    buildKbSearchParams,
    type KbArticleListParams,
    type KbSearchParams,
} from "../../../shared";

/** The `message` of a thrown `Error` or `ApiError`, else an `ApiError`'s `error` (e.g. "Article not found"), else `fallback`. */
function errorMessage(err: unknown, fallback: string): string {
    if (!err || typeof err !== "object") return fallback;
    if ("message" in err && typeof err.message === "string" && err.message) return err.message;
    if ("error" in err && typeof err.error === "string" && err.error) return err.error;
    return fallback;
}

/** Runs a request and maps it to an `ApiResult`, with `fallback` as the error when it fails without a message. */
async function result<T>(run: () => Promise<T>, fallback: string): Promise<ApiResult<T>> {
    try {
        return { success: true, data: await run(), error: null };
    } catch (err) {
        return { success: false, data: null, error: errorMessage(err, fallback) };
    }
}

const base = (slug: string) => `/v1/organization/${encodeURIComponent(slug)}/kb`;

/**
 * An organization's public knowledge base: published, public articles in public collections, and public tags. Only
 * available when the organization has turned its public knowledge base on. Responses may be cached for up to a minute,
 * then served stale for up to 5 more while the cache refreshes.
 *
 * @since v1.3.0
 */
export default {
    /**
     * Collections that have at least one public article, in the organization's order.
     *
     * @example
     * const { data: collections } = await Sayr.org.kb.collections("acme");
     *
     * @since v1.3.0
     */
    async collections(slug: string, opts?: RequestOptions): Promise<ApiResult<KbCollection[]>> {
        return result(
            async () => (await request<ApiSuccess<KbCollection[]>>(`${base(slug)}/collections`, opts)).data,
            "Failed to fetch knowledge base collections",
        );
    },

    /**
     * Public tags used by at least one public article, by name.
     *
     * @since v1.3.0
     */
    async tags(slug: string, opts?: RequestOptions): Promise<ApiResult<KbTagWithCount[]>> {
        return result(
            async () => (await request<ApiSuccess<KbTagWithCount[]>>(`${base(slug)}/tags`, opts)).data,
            "Failed to fetch knowledge base tags",
        );
    },

    /**
     * Public articles without their content, in the order the public knowledge base shows them (by collection,
     * then article). Optionally in one collection and/or with one tag.
     *
     * @example
     * await Sayr.org.kb.articles("acme", { collection: "getting-started", limit: 50 });
     *
     * @since v1.3.0
     */
    async articles(
        slug: string,
        params?: KbArticleListParams,
        opts?: RequestOptions,
    ): Promise<ApiResult<{ items: KbArticleSummary[]; pagination: Pagination }>> {
        return result(async () => {
            const q = buildKbArticleListParams(params).toString();
            const r = await request<ApiSuccess<KbArticleSummary[]> & { pagination: Pagination }>(
                `${base(slug)}/articles${q ? `?${q}` : ""}`,
                opts,
            );
            return { items: r.data, pagination: r.pagination };
        }, "Failed to fetch knowledge base articles");
    },

    /**
     * One public article with its content as ProseKit JSON, HTML and Markdown. An old slug (from before the article
     * was renamed) returns the article too: compare `data.slug` with the one you asked for to update your links.
     *
     * @example
     * const { data: article } = await Sayr.org.kb.article("acme", "setup");
     * if (article && article.slug !== "setup") redirect(`/help/${article.slug}`);
     *
     * @since v1.3.0
     */
    async article(slug: string, articleSlug: string, opts?: RequestOptions): Promise<ApiResult<KbArticle>> {
        return result(
            async () =>
                (await request<ApiSuccess<KbArticle>>(`${base(slug)}/articles/${encodeURIComponent(articleSlug)}`, opts))
                    .data,
            "Failed to fetch knowledge base article",
        );
    },

    /**
     * Searches titles, published text and public tags, best match first. A query under 2 characters returns no
     * results.
     *
     * @since v1.3.0
     */
    async search(
        slug: string,
        query: string,
        params?: KbSearchParams,
        opts?: RequestOptions,
    ): Promise<ApiResult<KbSearchHit[]>> {
        return result(
            async () =>
                (
                    await request<ApiSuccess<KbSearchHit[]>>(
                        `${base(slug)}/search?${buildKbSearchParams(query, params)}`,
                        opts,
                    )
                ).data,
            "Failed to search the knowledge base",
        );
    },
};

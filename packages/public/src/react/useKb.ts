import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiResult, RequestOptions } from "../client";
import type { ServerEventMessageType } from "../events/types";
import {
    buildKbArticleListParams,
    buildKbSearchParams,
    type KbArticleListParams,
    type KbSearchParams,
} from "../shared";
import type { KbArticle, KbArticleSummary, KbCollection, KbSearchHit, KbTagWithCount, Pagination } from "../types";
import { useSayrSSE } from "./useSayrSSE";
import Sayr from "..";

/**
 * Shared state for the knowledge base hooks: runs `load` when `key` changes (only the latest response is kept) and
 * again on the given SSE events. Refetches after an event skip cached responses, which may be up to a minute old.
 */
function useKbResource<T>(
    key: string | null,
    load: (opts: RequestOptions) => Promise<ApiResult<T>>,
    eventsUrl: string | undefined,
    events: Partial<Record<ServerEventMessageType, (data: { articleId?: string } | undefined) => boolean>>,
) {
    const [data, setData] = useState<T | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const mountedRef = useRef(true);
    const latestRequestRef = useRef(0);
    const loadRef = useRef(load);
    loadRef.current = load;

    useEffect(() => {
        // Set on every setup: StrictMode runs setup, cleanup, setup again on the same refs.
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const fetchData = useCallback(
        async (opts: RequestOptions = {}) => {
            if (key === null) {
                // Nothing to load: clear the last result and drop any response still on its way.
                latestRequestRef.current++;
                setData(null);
                setError(null);
                setLoading(false);
                return;
            }
            setLoading(true);
            setError(null);
            const requestId = ++latestRequestRef.current;
            const res = await loadRef.current(opts);
            if (!mountedRef.current || requestId !== latestRequestRef.current) return;
            if (!res.success) {
                setError(res.error);
                setData(null);
            } else {
                setData(res.data);
            }
            setLoading(false);
        },
        [key],
    );

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    const handlers: Partial<Record<ServerEventMessageType, (data: { articleId?: string } | undefined) => void>> = {};
    for (const [type, matches] of Object.entries(events) as [ServerEventMessageType, (d: unknown) => boolean][]) {
        handlers[type] = (eventData) => {
            if (matches(eventData)) fetchData({ cache: "no-cache" });
        };
    }
    useSayrSSE(eventsUrl, handlers);

    return { data, loading, error, refetch: () => fetchData({ cache: "no-cache" }) };
}

const always = () => true;
/** Lists change with any public knowledge base event. */
const LIST_EVENTS = { UPDATE_KB_PUBLIC_ARTICLE: always, UPDATE_KB_PUBLIC_INDEX: always };

/**
 * An organization's public knowledge base collections. With an SSE `eventsUrl` (`org.eventsUrl`), refetches when
 * the public knowledge base changes.
 *
 * @since v1.3.0
 */
export function useKbCollections(slug?: string, eventsUrl?: string) {
    const { data, ...rest } = useKbResource<KbCollection[]>(
        slug ?? null,
        (opts) => Sayr.org.kb.collections(slug ?? "", opts),
        eventsUrl,
        LIST_EVENTS,
    );
    return { collections: data ?? [], ...rest };
}

/**
 * Public tags used by public articles, by name. Refetches on knowledge base events when given an `eventsUrl`.
 *
 * @since v1.3.0
 */
export function useKbTags(slug?: string, eventsUrl?: string) {
    const { data, ...rest } = useKbResource<KbTagWithCount[]>(
        slug ?? null,
        (opts) => Sayr.org.kb.tags(slug ?? "", opts),
        eventsUrl,
        LIST_EVENTS,
    );
    return { tags: data ?? [], ...rest };
}

/**
 * Public articles (no content), optionally in one collection and/or with one tag. Refetches on knowledge base
 * events when given an `eventsUrl`.
 *
 * @since v1.3.0
 */
export function useKbArticles(slug?: string, params?: KbArticleListParams, eventsUrl?: string) {
    const query = buildKbArticleListParams(params).toString();
    const { data, ...rest } = useKbResource<{ items: KbArticleSummary[]; pagination: Pagination }>(
        slug ? `${slug}?${query}` : null,
        (opts) => Sayr.org.kb.articles(slug ?? "", params, opts),
        eventsUrl,
        LIST_EVENTS,
    );
    return { articles: data?.items ?? [], pagination: data?.pagination ?? null, ...rest };
}

/**
 * One public article with its content. An old slug returns the article too (check `article.slug`). Refetches when
 * this article or the public lists change, given an `eventsUrl`.
 *
 * @since v1.3.0
 */
export function useKbArticle(slug?: string, articleSlug?: string, eventsUrl?: string) {
    const key = slug && articleSlug ? `${slug}/${articleSlug}` : null;
    // The article's ID for this key. Kept through a failed refetch (e.g. it was hidden) so republishing it still
    // reloads; until it's known, any article event reloads.
    const articleIdRef = useRef<{ key: string | null; id: string | null }>({ key, id: null });
    if (articleIdRef.current.key !== key) articleIdRef.current = { key, id: null };
    const result = useKbResource<KbArticle>(
        key,
        (opts) => Sayr.org.kb.article(slug ?? "", articleSlug ?? "", opts),
        eventsUrl,
        {
            UPDATE_KB_PUBLIC_ARTICLE: (eventData) => {
                const id = articleIdRef.current.id;
                return id === null || eventData?.articleId === id;
            },
            UPDATE_KB_PUBLIC_INDEX: always,
        },
    );
    if (result.data) articleIdRef.current.id = result.data.id;
    const { data, ...rest } = result;
    return { article: data, ...rest };
}

/**
 * Searches the public knowledge base as `query` changes (debounce it yourself). Empty for queries under 2
 * characters.
 *
 * @since v1.3.0
 */
export function useKbSearch(slug?: string, query?: string, params?: KbSearchParams) {
    const trimmed = query?.trim() ?? "";
    const key = slug && trimmed.length >= 2 ? `${slug}?${buildKbSearchParams(trimmed, params)}` : null;
    const { data, ...rest } = useKbResource<KbSearchHit[]>(
        key,
        (opts) => Sayr.org.kb.search(slug ?? "", trimmed, params, opts),
        undefined,
        {},
    );
    return { results: key ? (data ?? []) : [], ...rest };
}

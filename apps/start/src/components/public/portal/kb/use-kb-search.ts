import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { normalizeSearchQuery, SEARCH_DEBOUNCE_MS, SEARCH_SERVER_MIN_LENGTH } from "@/lib/portal/search";
import { type PublicKbSearchHit, searchPublicKb } from "@/lib/serverFunctions/publicKnowledgeBase";

const NO_HITS: PublicKbSearchHit[] = [];

export interface KbSearchState {
	hits: PublicKbSearchHit[];
	/** The query (normalized) the hits are for; empty means nothing is being searched. */
	query: string;
	/** Typing hasn't settled yet, or a request is in flight. */
	isSearching: boolean;
	isError: boolean;
}

/**
 * Public knowledge base search (SAY-127) for the public search palette's Articles group. Debounced like the palette's
 * post search; the previous hits stay on screen while the next ones load.
 */
export function useKbSearch(orgSlug: string, rawQuery: string, opts: { enabled?: boolean } = {}): KbSearchState {
	const query = normalizeSearchQuery(rawQuery);
	const debounced = useDebouncedValue(query, SEARCH_DEBOUNCE_MS);
	const enabled = (opts.enabled ?? true) && debounced.length >= SEARCH_SERVER_MIN_LENGTH;

	const search = useQuery({
		queryKey: ["public-kb-search", orgSlug, debounced],
		queryFn: () => searchPublicKb({ data: { slug: orgSlug, q: debounced } }),
		enabled,
		placeholderData: keepPreviousData,
		staleTime: 1000 * 30,
		refetchOnWindowFocus: false,
	});

	const active = (opts.enabled ?? true) && query.length >= SEARCH_SERVER_MIN_LENGTH;
	return {
		hits: active ? (search.data ?? NO_HITS) : NO_HITS,
		query: active ? query : "",
		isSearching: active && (debounced !== query || search.isFetching),
		isError: active && search.isError,
	};
}

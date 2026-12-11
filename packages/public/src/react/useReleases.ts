import { useCallback, useEffect, useRef, useState } from "react";
import type { Pagination, Release } from "../types";
import { buildReleaseListParams, type ReleaseListParams } from "../shared";
import { useSayrSSE } from "./useSayrSSE";
import Sayr from "..";

/**
 * Lists an organization's public releases, refetching on release events when an SSE `eventsUrl` is given.
 *
 * @since v1.1.0
 */
export function useReleases(slug?: string, params?: ReleaseListParams, eventsUrl?: string) {
    const [releases, setReleases] = useState<Release[]>([]);
    const [pagination, setPagination] = useState<Pagination | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const mountedRef = useRef(true);
    // Only the latest request may update state: an older response can arrive after a newer one.
    const latestRequestRef = useRef(0);
    // `params` is usually a fresh object each render; refetch only when its query string changes.
    const paramsRef = useRef(params);
    paramsRef.current = params;
    const query = buildReleaseListParams(params).toString();

    useEffect(() => {
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const fetchReleases = useCallback(async () => {
        if (!slug) return;

        setLoading(true);
        setError(null);

        const requestId = ++latestRequestRef.current;
        const res = await Sayr.org.release.list(slug, paramsRef.current);

        if (!mountedRef.current || requestId !== latestRequestRef.current) return;

        if (!res.success || !res.data) {
            setError(res.error);
            setReleases([]);
            setPagination(null);
        } else {
            setReleases(res.data.items);
            setPagination(res.data.pagination);
        }

        setLoading(false);
    }, [slug, query]);

    useEffect(() => {
        fetchReleases();
    }, [fetchReleases]);

    useSayrSSE(eventsUrl, {
        [Sayr.EVENTS.UPDATE_RELEASES]: fetchReleases,
        [Sayr.EVENTS.UPDATE_LABELS]: fetchReleases,
        [Sayr.EVENTS.DELETE_RELEASE]: fetchReleases,
    });

    return {
        releases,
        pagination,
        loading,
        error,
        refetch: fetchReleases,
    };
}

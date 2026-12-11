import { useCallback, useEffect, useRef, useState } from "react";
import type { ReleaseDetail } from "../types";
import { useSayrSSE } from "./useSayrSSE";
import Sayr from "..";

/**
 * Fetches one public release with its public tasks. With an SSE `eventsUrl`, it refetches when a release or
 * task changes.
 *
 * @since v1.1.0
 */
export function useRelease(slug?: string, releaseSlug?: string, eventsUrl?: string) {
    const [release, setRelease] = useState<ReleaseDetail | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const mountedRef = useRef(true);
    // Only the latest request may update state: an older response can arrive after a newer one.
    const latestRequestRef = useRef(0);

    useEffect(() => {
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const fetchRelease = useCallback(async () => {
        if (!slug || !releaseSlug) return;

        setLoading(true);
        setError(null);

        const requestId = ++latestRequestRef.current;
        const res = await Sayr.org.release.get(slug, releaseSlug);

        if (!mountedRef.current || requestId !== latestRequestRef.current) return;

        if (!res.success) {
            setError(res.error);
            setRelease(null);
        } else {
            setRelease(res.data);
        }

        setLoading(false);
    }, [slug, releaseSlug]);

    useEffect(() => {
        fetchRelease();
    }, [fetchRelease]);

    useSayrSSE(eventsUrl, {
        [Sayr.EVENTS.UPDATE_RELEASES]: fetchRelease,
        [Sayr.EVENTS.UPDATE_LABELS]: fetchRelease,
        [Sayr.EVENTS.DELETE_RELEASE]: fetchRelease,
        [Sayr.EVENTS.CREATE_TASK]: fetchRelease,
        [Sayr.EVENTS.UPDATE_TASK]: fetchRelease,
    });

    return {
        release,
        loading,
        error,
        refetch: fetchRelease,
    };
}

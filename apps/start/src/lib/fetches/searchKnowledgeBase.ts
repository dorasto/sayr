import type { KbSearchHit } from "@repo/database";

/** A knowledge base search hit as the API sends it (dates as ISO strings). */
export type KbSearchResult = Omit<KbSearchHit, "publishedAt"> & { publishedAt: string | null };

const API_URL = import.meta.env.VITE_APP_ENV === "development" ? "/backend-api/internal" : "/api/internal";

/**
 * Searches knowledge base articles (drafts and private ones included) in the organizations the user belongs to, or
 * just `orgId`'s. Empty for queries under 2 characters.
 */
export async function searchKnowledgeBase(
	query: string,
	opts: { orgId?: string; limit?: number; signal?: AbortSignal } = {}
): Promise<KbSearchResult[]> {
	if (!query || query.trim().length < 2) return [];
	const params = new URLSearchParams({ q: query.trim(), limit: String(opts.limit ?? 10) });
	if (opts.orgId) params.set("org_id", opts.orgId);
	const res = await fetch(`${API_URL}/v1/admin/knowledge-base/search?${params.toString()}`, {
		credentials: "include",
		signal: opts.signal,
	});
	if (!res.ok) return [];
	const json = (await res.json()) as { success: boolean; data: KbSearchResult[] };
	return json.success ? json.data : [];
}

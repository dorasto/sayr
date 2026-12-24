/** A reader's own vote on a knowledge base article, as the API returns it. */
export interface KbReaderVote {
	direction: "up" | "down";
	message: string | null;
}

const API_URL = import.meta.env.VITE_APP_ENV === "development" ? "/backend-api/internal" : "/api/internal";

type VoteResponse = { success: true; data: KbReaderVote | null } | { success: false; error: string };

function voteUrl(articleId: string) {
	return `${API_URL}/v1/admin/knowledge-base/public/article/${encodeURIComponent(articleId)}/vote`;
}

/** The reader's vote on a public article (signed in or not), or null when they haven't voted. */
export async function getKbReaderVote(orgId: string, articleId: string): Promise<KbReaderVote | null> {
	const res = await fetch(`${voteUrl(articleId)}?org_id=${encodeURIComponent(orgId)}`, { credentials: "include" });
	if (!res.ok) return null;
	const json = (await res.json()) as VoteResponse;
	return json.success ? json.data : null;
}

/**
 * Votes on a public article with an optional message; `direction: null` removes the vote. Throws with the server's
 * message when it's refused (rate limit, too long, blocked).
 */
export async function sendKbReaderVote(
	orgId: string,
	articleId: string,
	direction: KbReaderVote["direction"] | null,
	message?: string
): Promise<KbReaderVote | null> {
	const res = await fetch(voteUrl(articleId), {
		method: "POST",
		credentials: "include",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ org_id: orgId, direction, message }),
	});
	const json = (await res.json().catch(() => null)) as VoteResponse | null;
	if (!res.ok || !json?.success) throw new Error(json && !json.success ? json.error : "Couldn't save your vote");
	return json.data;
}

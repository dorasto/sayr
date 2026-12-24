import { getRedis } from "@repo/queue";

export interface RateLimitResult {
	allowed: boolean;
	/** Only set when `allowed` is false. */
	retryAfterSeconds?: number;
}

/**
 * A fixed one-minute window counter in Redis: allows `limit` calls per minute for `key`. Callers choose the key
 * (e.g. `mcp:ratelimit:<user>:<org>`); the minute bucket is appended here. Used by the MCP limit (SAY-31) and the
 * knowledge base reader votes (SAY-128).
 */
export async function checkFixedWindowRateLimit(key: string, limit: number): Promise<RateLimitResult> {
	const redis = getRedis();
	const bucket = Math.floor(Date.now() / 60_000);
	const bucketKey = `${key}:${bucket}`;

	const count = await redis.incr(bucketKey);
	if (count === 1) {
		// First hit in this window — set the expiry once. A couple of seconds of
		// slack beyond the window itself means a slow second request can't find
		// the key gone and silently reset the count.
		await redis.expire(bucketKey, 62);
	}

	if (count > limit) {
		const secondsIntoWindow = Math.floor(Date.now() / 1000) % 60;
		return { allowed: false, retryAfterSeconds: 60 - secondsIntoWindow };
	}

	return { allowed: true };
}

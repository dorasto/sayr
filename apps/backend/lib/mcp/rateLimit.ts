import { checkFixedWindowRateLimit, type RateLimitResult } from "../rateLimit";

/**
 * Per-(user, org) MCP rate limit (SAY-31) — a fixed one-minute window, keyed by
 * whichever org the tool call targets, never pooled across an org's members.
 * See `getMcpRateLimitPerMinute` in `@repo/edition` for the ceiling by plan.
 */
export type McpRateLimitResult = RateLimitResult;

export function checkMcpRateLimit(userId: string, orgId: string, limit: number): Promise<McpRateLimitResult> {
	return checkFixedWindowRateLimit(`mcp:ratelimit:${userId}:${orgId}`, limit);
}

import { afterEach, describe, expect, it } from "bun:test";
import Sayr, { type KbArticleSummary } from "../src";

const realFetch = globalThis.fetch;
let requested: { url: string; cache?: RequestCache }[] = [];

/** Replaces `fetch` with one that records the URL and cache mode and answers `body` with `status`. */
function respond(body: unknown, status = 200) {
    requested = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        requested.push({ url: String(input), cache: init?.cache });
        return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
}

afterEach(() => {
    globalThis.fetch = realFetch;
});

const summary = { id: "a1", title: "Setup", slug: "setup", tags: [] } as unknown as KbArticleSummary;
const pagination = { page: 1, limit: 20, totalItems: 1, totalPages: 1, hasMore: false };

describe("Sayr.org.kb", () => {
    it("lists articles with top-level pagination and only the params given", async () => {
        respond({ success: true, data: [summary], pagination });
        const res = await Sayr.org.kb.articles("acme", { collection: "guides" });
        expect(res.data).toEqual({ items: [summary], pagination });
        const url = new URL(requested[0]?.url ?? "");
        expect(url.pathname).toBe("/v1/organization/acme/kb/articles");
        expect([...url.searchParams.keys()]).toEqual(["collection"]);
    });

    it("gets an article by an encoded slug", async () => {
        respond({ success: true, data: { ...summary, contentHtml: "<p>Hi</p>" } });
        const res = await Sayr.org.kb.article("acme", "a b");
        expect(res.success).toBe(true);
        expect(requested[0]?.url).toEndWith("/v1/organization/acme/kb/articles/a%20b");
    });

    it("sends the search text and filters", async () => {
        respond({ success: true, data: [] });
        await Sayr.org.kb.search("acme", "reset password", { tag: "t1", limit: 5 });
        const url = new URL(requested[0]?.url ?? "");
        expect(url.pathname).toBe("/v1/organization/acme/kb/search");
        expect(url.searchParams.get("q")).toBe("reset password");
        expect(url.searchParams.get("tag")).toBe("t1");
        expect(url.searchParams.get("limit")).toBe("5");
    });

    it("passes the cache mode through to fetch", async () => {
        respond({ success: true, data: [] });
        await Sayr.org.kb.collections("acme", { cache: "no-cache" });
        expect(requested[0]?.cache).toBe("no-cache");
    });

    it("returns the API's error when the knowledge base is off", async () => {
        respond({ success: false, error: "Knowledge base not available" }, 404);
        const res = await Sayr.org.kb.tags("acme");
        expect(res.success).toBe(false);
        expect(res.data).toBeNull();
        expect(res.error).toBe("Knowledge base not available");
    });
});

describe("Sayr.EVENTS", () => {
    it("has the knowledge base events", () => {
        expect(Sayr.EVENTS.UPDATE_KB_PUBLIC_ARTICLE).toBe("UPDATE_KB_PUBLIC_ARTICLE");
        expect(Sayr.EVENTS.UPDATE_KB_PUBLIC_INDEX).toBe("UPDATE_KB_PUBLIC_INDEX");
    });
});

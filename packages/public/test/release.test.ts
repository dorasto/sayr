import { afterEach, describe, expect, it } from "bun:test";
import Sayr, { type Release } from "../src";

const realFetch = globalThis.fetch;
let requested: string[] = [];

/** Replaces `fetch` with one that records the URL and answers `body` with `status`. */
function respond(body: unknown, status = 200) {
    requested = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
        requested.push(String(input));
        return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
}

afterEach(() => {
    globalThis.fetch = realFetch;
});

const release = { id: "r1", slug: "v1", name: "v1", status: "released", labels: [{ id: "l1", name: "Backend" }] } as Release;
const pagination = { page: 1, limit: 10, totalItems: 1, totalPages: 1, hasMore: false };

describe("Sayr.org.release.list", () => {
    it("reads releases and pagination nested in data", async () => {
        respond({ success: true, data: { releases: [release], pagination } });
        const res = await Sayr.org.release.list("acme");
        expect(res.success).toBe(true);
        expect(res.data).toEqual({ items: [release], pagination });
    });

    it("also reads the tasks-style shape (array data, top-level pagination)", async () => {
        respond({ success: true, data: [release], pagination });
        const res = await Sayr.org.release.list("acme");
        expect(res.data).toEqual({ items: [release], pagination });
    });

    it("sends statuses comma-separated and leaves unset params to the API defaults", async () => {
        respond({ success: true, data: { releases: [], pagination } });
        await Sayr.org.release.list("acme", { status: ["planned", "in-progress", "released"], order: "desc" });
        const url = new URL(requested[0] ?? "");
        expect(url.pathname).toBe("/v1/organization/acme/releases");
        expect(url.searchParams.get("status")).toBe("planned,in-progress,released");
        expect(url.searchParams.get("order")).toBe("desc");
        expect(url.searchParams.has("limit")).toBe(false);
        expect(url.searchParams.has("page")).toBe(false);
    });

    it("returns the API error message on failure", async () => {
        respond({ success: false, error: "Invalid status", message: "bad status" }, 400);
        const res = await Sayr.org.release.list("acme", { status: "released" });
        expect(res).toEqual({ success: false, data: null, error: "bad status" });
    });
});

describe("Sayr.org.release.get", () => {
    it("encodes the release slug and returns the release with its tasks", async () => {
        const detail = { ...release, githubPullRequests: [], tasks: [] };
        respond({ success: true, data: detail });
        const res = await Sayr.org.release.get("acme", "v1 beta");
        expect(requested[0]).toBe("https://api.sayr.io/v1/organization/acme/releases/v1%20beta");
        expect(res.data).toEqual(detail);
    });
});

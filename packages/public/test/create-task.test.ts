import { afterEach, describe, expect, it } from "bun:test";
import Sayr from "../src";

const realFetch = globalThis.fetch;

afterEach(() => {
    globalThis.fetch = realFetch;
});

describe("Sayr.me.createTask", () => {
    it("sends visibility, labels, assignees, parent and release, and returns the stored visibility", async () => {
        let sent: unknown;
        let request: unknown;
        const created = { id: "t1", shortId: 1, title: "Hi", orgSlug: "acme", visible: "private", publicPortalUrl: "" };
        globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
            request = { url: String(url), method: init?.method };
            sent = JSON.parse(String(init?.body));
            return new Response(JSON.stringify({ success: true, data: created }), {
                headers: { "Content-Type": "application/json" },
            });
        }) as typeof fetch;

        const input = {
            orgId: "acme",
            title: "Hi",
            visible: "public" as const,
            releaseId: "v1",
            parentId: "12",
            labelIds: ["l1"],
            assigneeIds: ["u1"],
        };
        const res = await Sayr.me.createTask(input);
        expect(request).toEqual({ url: "https://api.sayr.io/v1/me/task", method: "POST" });
        expect(sent).toEqual(input);
        expect(res.data?.visible).toBe("private");
    });
});

describe("Sayr.me.createTask private support check", () => {
    /** A server whose spec lists `fields`; `null` means the spec can't be read. Returns the paths requested. */
    function mockServer(baseUrl: string, fields: string[] | null) {
        Sayr.client.setBaseUrl(baseUrl);
        const paths: string[] = [];
        globalThis.fetch = (async (url: string | URL | Request) => {
            const path = String(url).slice(baseUrl.length);
            paths.push(path);
            if (path === "/v1/openapi.json") {
                if (!fields) return new Response("nope", { status: 500 });
                const properties = Object.fromEntries(fields.map((field) => [field, {}]));
                const content = { "application/json": { schema: { properties } } };
                return Response.json({ paths: { "/me/task": { post: { requestBody: { content } } } } });
            }
            return Response.json({ success: true, data: { id: "t1" } });
        }) as typeof fetch;
        return paths;
    }
    const input = { orgId: "acme", title: "Hi" };

    afterEach(() => Sayr.client.resetClient());

    it("sends private tasks to a server that supports them, checking only once", async () => {
        const paths = mockServer("https://new.test", ["title", "visible"]);
        expect((await Sayr.me.createTask(input)).success).toBe(true);
        expect((await Sayr.me.createTask({ ...input, visible: "private" })).success).toBe(true);
        expect(paths).toEqual(["/v1/openapi.json", "/v1/me/task", "/v1/me/task"]);
    });

    it("never sends a private task to a server that would make it public", async () => {
        for (const [baseUrl, fields] of [["https://old.test", ["title"]], ["https://down.test", null]] as const) {
            const paths = mockServer(baseUrl, fields && [...fields]);
            for (const visible of [undefined, "private"] as const) {
                const res = await Sayr.me.createTask({ ...input, visible });
                expect(res.success).toBe(false);
                expect(res.error).toContain("nothing was created");
            }
            expect(paths).not.toContain("/v1/me/task");
        }
    });

    it("sends the task to the server it checked, even if the base URL changes meanwhile", async () => {
        const urls: string[] = [];
        Sayr.client.setBaseUrl("https://checked.test");
        globalThis.fetch = (async (url: string | URL | Request) => {
            urls.push(String(url));
            if (!String(url).endsWith("/openapi.json")) return Response.json({ success: true, data: { id: "t1" } });
            Sayr.client.setBaseUrl("https://other.test");
            const content = { "application/json": { schema: { properties: { visible: {} } } } };
            return Response.json({ paths: { "/me/task": { post: { requestBody: { content } } } } });
        }) as typeof fetch;
        expect((await Sayr.me.createTask(input)).success).toBe(true);
        expect(urls).toEqual(["https://checked.test/v1/openapi.json", "https://checked.test/v1/me/task"]);
    });

    it("still creates public tasks on an older server", async () => {
        const paths = mockServer("https://old.test", ["title"]);
        expect((await Sayr.me.createTask({ ...input, visible: "public" })).success).toBe(true);
        expect(paths).toEqual(["/v1/me/task"]);
    });
});

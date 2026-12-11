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

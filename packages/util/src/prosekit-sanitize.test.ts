import { describe, expect, it } from "vitest";
import { isSafeLinkHref, sanitizeDocJSON } from "./prosekit-sanitize";

describe("isSafeLinkHref", () => {
	it("allows http, https and mailto", () => {
		expect(isSafeLinkHref("https://sayr.io/docs")).toBe(true);
		expect(isSafeLinkHref("http://localhost:3000")).toBe(true);
		expect(isSafeLinkHref("mailto:team@sayr.io")).toBe(true);
		expect(isSafeLinkHref("  HTTPS://sayr.io  ")).toBe(true);
	});

	it("rejects script-capable and other schemes", () => {
		expect(isSafeLinkHref("javascript:alert(1)")).toBe(false);
		expect(isSafeLinkHref("JavaScript:alert(1)")).toBe(false);
		expect(isSafeLinkHref(" \tjava\nscript:alert(1)")).toBe(false);
		expect(isSafeLinkHref("data:text/html,<script>alert(1)</script>")).toBe(false);
		expect(isSafeLinkHref("vbscript:msgbox(1)")).toBe(false);
		expect(isSafeLinkHref("file:///etc/passwd")).toBe(false);
	});

	it("rejects text that is not an absolute URL", () => {
		expect(isSafeLinkHref("")).toBe(false);
		expect(isSafeLinkHref("example.com")).toBe(false);
		expect(isSafeLinkHref("/relative/path")).toBe(false);
		expect(isSafeLinkHref("not a url")).toBe(false);
	});
});

describe("sanitizeDocJSON", () => {
	const doc = (content: unknown[]) => ({ type: "doc", content }) as Parameters<typeof sanitizeDocJSON>[0];

	it("drops unsafe link marks but keeps their text and safe links", () => {
		const out = sanitizeDocJSON(
			doc([
				{
					type: "paragraph",
					content: [
						{ type: "text", text: "bad", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }] },
						{ type: "text", text: "good", marks: [{ type: "link", attrs: { href: "sayr.io/docs" } }] },
					],
				},
			])
		);
		const [bad, good] = out.content?.[0]?.content ?? [];
		expect(bad?.text).toBe("bad");
		expect(bad?.marks).toEqual([]);
		expect(good?.marks).toEqual([{ type: "link", attrs: { href: "https://sayr.io/docs" } }]);
	});

	it("checks the scheme a browser sees, ignoring tabs and newlines", () => {
		const hrefs = ["java\tscript:0//%0aalert(1)", " java\nscript:alert(1)", "\u0001javascript:alert(1)"];
		const out = sanitizeDocJSON(
			doc([
				{
					type: "paragraph",
					content: hrefs.map((href) => ({ type: "text", text: "x", marks: [{ type: "link", attrs: { href } }] })),
				},
			])
		);
		expect(out.content?.[0]?.content?.map((node) => node.marks)).toEqual([[], [], []]);
	});

	it("trims a long whitespace run quickly", () => {
		const href = `https://example.com/${" ".repeat(64000)}x`;
		const started = performance.now();
		sanitizeDocJSON(doc([{ type: "text", text: "x", marks: [{ type: "link", attrs: { href } }] }]));
		expect(performance.now() - started).toBeLessThan(200);
	});

	it("keeps absolute https and mailto links as they are", () => {
		const out = sanitizeDocJSON(
			doc([
				{
					type: "paragraph",
					content: [
						{ type: "text", text: "a", marks: [{ type: "link", attrs: { href: "https://sayr.io/a?b=1" } }] },
						{ type: "text", text: "m", marks: [{ type: "link", attrs: { href: "mailto:team@sayr.io" } }] },
					],
				},
			])
		);
		expect(out.content?.[0]?.content?.map((node) => node.marks?.[0]?.attrs?.href)).toEqual([
			"https://sayr.io/a?b=1",
			"mailto:team@sayr.io",
		]);
	});

	it("nulls unsafe media sources and keeps safe ones", () => {
		const out = sanitizeDocJSON(
			doc([
				{ type: "image", attrs: { src: "java\tscript:alert(1)" } },
				{ type: "image", attrs: { src: "https://cdn.sayr.io/a.png" } },
				{ type: "image", attrs: { src: "data:image/png;base64,AAAA" } },
			])
		);
		expect(out.content?.map((node) => node.attrs?.src)).toEqual([
			null,
			"https://cdn.sayr.io/a.png",
			"data:image/png;base64,AAAA",
		]);
	});

	it("does not change the input", () => {
		const input = doc([{ type: "image", attrs: { src: "javascript:x" } }]);
		sanitizeDocJSON(input);
		expect(input.content?.[0]?.attrs?.src).toBe("javascript:x");
	});
});

import { describe, expect, it } from "bun:test";
import type { schema } from "@repo/database";
import { prosekitJSONToHTML } from "./html";
import { prosekitJSONToMarkdown } from "./markdown";

const text = (value: string): schema.NodeJSON => ({ type: "text", text: value });
const paragraph = (value: string): schema.NodeJSON => ({ type: "paragraph", content: [text(value)] });
/** One flat editor list item (prosemirror-flat-list): its own paragraph, then any nested items. */
const item = (
	kind: "bullet" | "ordered" | "task",
	value: string,
	children: schema.NodeJSON[] = [],
	attrs: Record<string, unknown> = {}
): schema.NodeJSON => ({
	type: "list",
	attrs: { kind, order: null, checked: false, collapsed: false, ...attrs },
	content: [paragraph(value), ...children],
});
const doc = (...content: schema.NodeJSON[]): schema.NodeJSON => ({ type: "doc", content });

describe("flat editor lists", () => {
	const nested = doc(
		paragraph("Intro"),
		item("bullet", "a", [item("bullet", "a1", [item("bullet", "a1x")]), item("bullet", "a2")]),
		item("bullet", "b"),
		paragraph("Outro")
	);

	it("serializes nested bullets to one <ul> of <li> per level", () => {
		expect(prosekitJSONToHTML(nested)).toBe(
			"<p>Intro</p>" +
				"<ul><li><p>a</p><ul><li><p>a1</p><ul><li><p>a1x</p></li></ul></li><li><p>a2</p></li></ul></li>" +
				"<li><p>b</p></li></ul>" +
				"<p>Outro</p>"
		);
	});

	it("serializes nested bullets to indented, tight Markdown", () => {
		expect(prosekitJSONToMarkdown(nested)).toBe("Intro\n\n- a\n  - a1\n    - a1x\n  - a2\n- b\n\nOutro");
	});

	it("keeps an ordered list's start number", () => {
		const ordered = doc(item("ordered", "x", [], { order: 3 }), item("ordered", "y"));
		expect(prosekitJSONToHTML(ordered)).toBe('<ol start="3"><li><p>x</p></li><li><p>y</p></li></ol>');
		expect(prosekitJSONToMarkdown(ordered)).toBe("3. x\n4. y");
	});

	it("splits adjacent bullet and ordered items into separate lists", () => {
		const mixed = doc(item("bullet", "dot"), item("ordered", "one"));
		expect(prosekitJSONToHTML(mixed)).toBe("<ul><li><p>dot</p></li></ul><ol><li><p>one</p></li></ol>");
	});

	it("renders task items with their checkbox state", () => {
		const tasks = doc(item("task", "done", [], { checked: true }), item("task", "open"));
		expect(prosekitJSONToMarkdown(tasks)).toBe("- [x] done\n- [ ] open");
		expect(prosekitJSONToHTML(tasks)).toBe(
			'<ul><li class="task-list-item" data-checked="true"><input type="checkbox" disabled="" checked=""><div><p>done</p></div></li>' +
				'<li class="task-list-item" data-checked="false"><input type="checkbox" disabled=""><div><p>open</p></div></li></ul>'
		);
	});
});

describe("Markdown attribute escaping", () => {
	it("keeps media attrs inside their quotes", () => {
		const md = prosekitJSONToMarkdown(
			doc({ type: "image", attrs: { src: 'x" onerror="alert(1)', width: '1" onload="x', height: 20 } })
		);
		expect(md).toBe('<img src="x&quot; onerror=&quot;alert(1)" />');
	});

	it("keeps normal media as it was", () => {
		const md = prosekitJSONToMarkdown(
			doc({ type: "image", attrs: { src: "https://cdn.sayr.io/a.png?w=1&h=2", width: 300, height: 200 } })
		);
		expect(md).toBe('<img src="https://cdn.sayr.io/a.png?w=1&amp;h=2" width="300" height="200" />');
	});

	it("keeps a link destination and title from ending early", () => {
		const md = prosekitJSONToMarkdown(
			doc({
				type: "paragraph",
				content: [
					{
						type: "text",
						text: "docs",
						marks: [{ type: "link", attrs: { href: "https://a.io/x)<img src=y>", title: 'a "b"' } }],
					},
				],
			})
		);
		expect(md).toBe('[docs](https://a.io/x\\)%3Cimg%20src=y%3E "a \\"b\\"")');
	});

	it("drops characters that would end a code fence's language", () => {
		const md = prosekitJSONToMarkdown(
			doc({ type: "codeBlock", attrs: { language: "ts\n<script>" }, content: [text("let a = 1;")] })
		);
		expect(md.split("\n")[0]).toBe("```tsscript");
	});
});

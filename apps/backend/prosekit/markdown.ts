import type { schema } from "@repo/database";
import { MarkdownSerializer } from "prosemirror-markdown";
import { normalizeFlatLists } from "./normalizeLists";
import { prosekitSchema } from "./schema";

// Stored attrs are user-supplied; escape them for where they land so a value can't close the attribute, fence or
// link and add HTML of its own. Text goes through MarkdownSerializer's Markdown escaping, which leaves HTML-looking
// text (`<b>`) as typed, as in any Markdown: readers that render raw HTML must sanitize it.

/** A value safe inside a double-quoted HTML attribute. */
function escapeHtmlAttr(value: unknown): string {
	return String(value ?? "")
		.replace(/&/g, "&amp;")
		.replace(/"/g, "&quot;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

/** ` width="…" height="…"` when both are positive numbers, else nothing. */
function mediaDims(width: unknown, height: unknown): string {
	const w = Number(width);
	const h = Number(height);
	return w > 0 && h > 0 ? ` width="${Math.round(w)}" height="${Math.round(h)}"` : "";
}

/** A link destination that can't end the `(...)` early: spaces and angle brackets percent-encoded, parens escaped. */
function markdownLinkDestination(href: unknown): string {
	return String(href ?? "")
		.replace(/[\s<>]/g, (ch) => encodeURIComponent(ch))
		.replace(/[\\()]/g, (ch) => `\\${ch}`);
}

/** A link title for `"…"`: quotes and backslashes escaped, line breaks flattened. */
function markdownLinkTitle(title: unknown): string {
	return String(title)
		.replace(/[\\"]/g, (ch) => `\\${ch}`)
		.replace(/\s+/g, " ");
}

const markdownSerializer = new MarkdownSerializer(
	{
		doc: (state, node) => {
			state.renderContent(node);
		},
		paragraph: (state, node) => {
			state.renderInline(node);
			state.closeBlock(node);
		},
		heading: (state, node) => {
			// Clamp: `level` comes from user-supplied JSON — a huge/negative value would
			// make String.repeat throw (RangeError) or allocate an enormous string.
			const level = Math.min(Math.max(Math.trunc(Number(node.attrs.level)) || 1, 1), 6);
			state.write(`${"#".repeat(level)} `);
			state.renderInline(node);
			state.closeBlock(node);
		},
		blockquote: (state, node) => {
			state.wrapBlock("> ", null, node, () => state.renderContent(node));
		},
		codeBlock: (state, node) => {
			// The info string can't hold a newline or backtick, or it would end the fence.
			const language = String(node.attrs.language || "").replace(/[^\w+#.-]/g, "");
			state.write(`\`\`\`${language}\n`);
			state.text(node.textContent, false);
			state.ensureNewLine();
			state.write("```");
			state.closeBlock(node);
		},
		bulletList: (state, node) => {
			state.renderList(node, "  ", () => "- ");
		},
		orderedList: (state, node) => {
			const start = node.attrs.start || 1;
			state.renderList(node, "  ", (i) => `${start + i}. `);
		},
		listItem: (state, node) => {
			if (node.attrs.checked !== null) state.write(node.attrs.checked ? "[x] " : "[ ] ");
			state.renderContent(node);
		},
		horizontalRule: (state, node) => {
			state.write("---");
			state.closeBlock(node);
		},
		hardBreak: (state) => {
			state.write("  \n");
		},
		image: (state, node) => {
			const { src, width, height } = node.attrs;
			state.write(`<img src="${escapeHtmlAttr(src)}"${mediaDims(width, height)} />`);
			state.closeBlock(node);
		},
		video: (state, node) => {
			state.write(`<video src="${escapeHtmlAttr(node.attrs.src)}" controls></video>`);
			state.closeBlock(node);
		},
		gif: (state, node) => {
			const { src, width, height } = node.attrs;
			state.write(`<img src="${escapeHtmlAttr(src)}"${mediaDims(width, height)} />`);
			state.closeBlock(node);
		},
		mention: (state, node) => {
			state.write(node.attrs.value || "");
		},
		table: (state, node) => {
			const rows: string[][] = [];

			node.forEach((row) => {
				if (row.type.name !== "tableRow") return;
				const cells: string[] = [];
				row.forEach((cell) => {
					cells.push(cell.textContent.replace(/\|/g, "\\|").replace(/\n/g, " "));
				});
				rows.push(cells);
			});

			if (rows.length === 0) return;

			const colCount = rows[0]?.length ?? 0;
			state.write(`| ${rows[0]?.join(" | ")} |\n`);
			state.write(`| ${Array(colCount).fill("---").join(" | ")} |\n`);

			for (let i = 1; i < rows.length; i++) {
				state.write(`| ${rows[i]?.join(" | ")} |\n`);
			}

			state.closeBlock(node);
		},
		tableRow: () => {
			// Handled by table
		},
		tableCell: () => {
			// Handled by table
		},
		tableHeader: () => {
			// Handled by table
		},
		text: (state, node) => {
			// Unfilled template prompts ("Answer...") aren't content — leave them out.
			if (node.marks.some((mark) => mark.type.name === "templatePlaceholder")) return;
			state.text(node.text || "");
		},
	},
	{
		bold: { open: "**", close: "**", mixable: true, expelEnclosingWhitespace: true },
		italic: { open: "*", close: "*", mixable: true, expelEnclosingWhitespace: true },
		strike: { open: "~~", close: "~~", mixable: true, expelEnclosingWhitespace: true },
		code: { open: "`", close: "`", escape: false },
		underline: { open: "<u>", close: "</u>" },
		// The text itself is dropped by the `text` serializer above; this entry only
		// stops MarkdownSerializer throwing on an unsupported mark.
		templatePlaceholder: { open: "", close: "" },
		link: {
			open: "[",
			close: (_, mark) => {
				const href = markdownLinkDestination(mark.attrs.href);
				const title = mark.attrs.title;
				return title ? `](${href} "${markdownLinkTitle(title)}")` : `](${href})`;
			},
		},
	}
);

/**
 * Drops marks this schema doesn't define. nodeFromJSON throws on the first unknown
 * mark, which turns the whole document into "[Invalid content]" — a mark added to
 * the editor but not mirrored in ./schema.ts should cost its formatting, not the text.
 */
function stripUnknownMarks(node: schema.NodeJSON): schema.NodeJSON {
	return {
		...node,
		...(node.marks && { marks: node.marks.filter((mark) => mark.type in prosekitSchema.marks) }),
		...(node.content && { content: node.content.map(stripUnknownMarks) }),
	};
}

export function prosekitJSONToMarkdown(jsonDoc: schema.NodeJSON): string {
	try {
		const node = prosekitSchema.nodeFromJSON(normalizeFlatLists(stripUnknownMarks(jsonDoc)));
		// Tight lists: no blank line between items (editor lists have no loose/tight distinction).
		return markdownSerializer.serialize(node, { tightLists: true });
	} catch (error) {
		console.error("ProseKit → Markdown conversion failed:", error);
		return "[Invalid content]";
	}
}

import type { schema } from "@repo/database";

type NodeJSON = schema.NodeJSON;

/**
 * Rewrites the editor's flat lists into nested `bulletList`/`orderedList` > `listItem` trees for serializing.
 *
 * The editor (prosemirror-flat-list) stores one `list` node per item. The node has no list wrapper and nests
 * by placing child `list` nodes inside an item (see the `list` node in ./schema.ts). Serialized as-is, every
 * item becomes its own `<ul>` with no `<li>`, and Markdown prefixes a nested item's marker onto its parent's
 * (`- - item`). This groups each run of adjacent items of the same family (ordered vs. bullet/task/toggle)
 * into one wrapper so the HTML and Markdown serializers emit real lists. A task item keeps its checkbox state
 * in `listItem.attrs.checked`. Every other item has `checked: null`.
 */
export function normalizeFlatLists(doc: NodeJSON): NodeJSON {
	return doc.content ? { ...doc, content: normalizeContent(doc.content) } : doc;
}

function normalizeContent(content: NodeJSON[]): NodeJSON[] {
	const out: NodeJSON[] = [];
	let group: { ordered: boolean; start: number; items: NodeJSON[] } | null = null;

	const flush = () => {
		if (!group) return;
		out.push(
			group.ordered
				? { type: "orderedList", attrs: { start: group.start }, content: group.items }
				: { type: "bulletList", content: group.items }
		);
		group = null;
	};

	for (const child of content) {
		if (child.type !== "list") {
			flush();
			out.push(child.content ? { ...child, content: normalizeContent(child.content) } : child);
			continue;
		}
		const ordered = child.attrs?.kind === "ordered";
		if (!group || group.ordered !== ordered) {
			flush();
			group = { ordered, start: Number(child.attrs?.order) || 1, items: [] };
		}
		group.items.push({
			type: "listItem",
			attrs: { checked: child.attrs?.kind === "task" ? Boolean(child.attrs.checked) : null },
			content: normalizeContent(child.content ?? []),
		});
	}
	flush();
	return out;
}

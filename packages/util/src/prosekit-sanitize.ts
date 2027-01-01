/**
 * Making stored ProseKit documents safe to render outside the editor: SSR HTML in the web app, the comment-history
 * diff viewer, and the public knowledge base API (SAY-129). Moved here from apps/start so every renderer calls the same
 * rules. Typed structurally (`DocNodeJSON`) so this file needs neither prosekit nor `@repo/database` and works in
 * browser and server bundles; a real `NodeJSON` from either is assignable.
 */
export interface DocNodeJSON {
	type: string;
	text?: string;
	attrs?: Record<string, unknown>;
	marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
	content?: DocNodeJSON[];
}

type MarkJSON = NonNullable<DocNodeJSON["marks"]>[number];

const SAFE_LINK_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:", "mailto:"]);
const SCHEME_PATTERN = /^[a-z][a-z\d+\-.]*:/i;

/**
 * Whether an editor link target may be stored or followed: only absolute `http:`, `https:` and `mailto:` URLs. Anything
 * that does not parse (including scheme-less text) or uses another scheme (`javascript:`, `data:`, `vbscript:` ...) is
 * rejected. Leading/trailing whitespace is ignored; the URL parser strips embedded tabs and newlines itself.
 */
export function isSafeLinkHref(href: string): boolean {
	try {
		return SAFE_LINK_PROTOCOLS.has(new URL(href.trim()).protocol);
	} catch {
		return false;
	}
}

/**
 * Whether a stored media `src` (image, gif, video) may be rendered: `http(s)`, `data:image/...`, or scheme-less
 * (relative) URLs. Control characters and whitespace are stripped before the scheme check, since browsers ignore
 * them when parsing (`java\tscript:` is still `javascript:`).
 */
function isSafeMediaSrc(src: string): boolean {
	// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control chars is the point
	const cleaned = src.replace(/[\u0000- ]/g, "");
	if (!SCHEME_PATTERN.test(cleaned)) return true;
	if (/^data:image\//i.test(cleaned)) return true;
	return /^https?:/i.test(cleaned);
}

/**
 * Attr fixes for stored shapes the schema would reject on load. A codeBlock's `language` must be a string, but the
 * backend's Markdown parser stored `null` for fences with no language (SAY-105), which made `nodeFromJSON` throw and
 * crashed the whole task page. `""` is what the editor already treats as plain text.
 */
function normalizeNodeAttrs(node: DocNodeJSON): DocNodeJSON["attrs"] {
	if (node.type === "codeBlock" && typeof node.attrs?.language !== "string") {
		return { ...node.attrs, language: "" };
	}
	return node.attrs;
}

function normalizeNode(node: DocNodeJSON): DocNodeJSON {
	const next: DocNodeJSON = { ...node };
	const attrs = normalizeNodeAttrs(node);
	if (attrs !== node.attrs) next.attrs = attrs;
	if (node.content) next.content = node.content.map(normalizeNode);
	return next;
}

/** Returns a copy of a stored ProseKit document the editor can load (see normalizeNodeAttrs). Content is unchanged. */
export function normalizeDocJSON<T extends DocNodeJSON>(node: T): T {
	return normalizeNode(node) as T;
}

/**
 * The href a stored link should render with, or null to drop the link. Tabs and newlines are removed and surrounding
 * whitespace/control characters trimmed first, as the URL parser does, so the scheme checked is the one a browser
 * sees (`java\tscript:` is `javascript:`). Scheme-less hrefs become `https://...`, matching the editor (`normalizeUrl`
 * in @repo/ui), so renderers outside the editor don't emit them as relative links.
 */
/**
 * Trims leading/trailing control characters and spaces (code points up to U+0020), as the URL parser does. A scan,
 * not a `[...]+$` regex, which backtracks quadratically on a long space run followed by other text.
 */
function trimControl(value: string): string {
	let start = 0;
	let end = value.length;
	while (start < end && value.charCodeAt(start) <= 0x20) start++;
	while (end > start && value.charCodeAt(end - 1) <= 0x20) end--;
	return value.slice(start, end);
}

function safeLinkHref(href: string): string | null {
	const cleaned = trimControl(href.replace(/[\t\n\r]/g, ""));
	if (!cleaned) return null;
	const target = SCHEME_PATTERN.test(cleaned) ? cleaned : `https://${cleaned}`;
	return isSafeLinkHref(target) ? target : null;
}

/** The mark as it should render, or null to drop it (an unsafe link; its text stays). */
function sanitizeMark(mark: MarkJSON): MarkJSON | null {
	if (mark.type !== "link") return mark;
	const href = mark.attrs?.href;
	const safe = typeof href === "string" ? safeLinkHref(href) : null;
	if (safe === null) return null;
	return safe === href ? mark : { ...mark, attrs: { ...mark.attrs, href: safe } };
}

function sanitizeNode(node: DocNodeJSON): DocNodeJSON {
	const next: DocNodeJSON = { ...node };
	if (node.marks) {
		next.marks = node.marks.map(sanitizeMark).filter((mark): mark is MarkJSON => mark !== null);
	}
	const attrs = normalizeNodeAttrs(node);
	if (attrs !== node.attrs) next.attrs = attrs;
	const src = node.attrs?.src;
	if (typeof src === "string" && !isSafeMediaSrc(src)) {
		next.attrs = { ...next.attrs, src: null };
	}
	if (node.content) {
		next.content = node.content.map(sanitizeNode);
	}
	return next;
}

/**
 * Returns a copy of a ProseKit document with unsafe URLs removed, for paths that serialize stored content through the
 * schema's raw `toDOM` (SSR HTML, the comment-history diff viewer, the public knowledge base API) and so bypass the
 * React link view's own check. Link marks whose href isn't `http(s)`/`mailto` are dropped, keeping their text;
 * scheme-less hrefs are rewritten to `https://...`, matching the editor. Media `src`s that aren't `http(s)`, relative
 * or `data:image/` are nulled.
 */
export function sanitizeDocJSON<T extends DocNodeJSON>(node: T): T {
	return sanitizeNode(node) as T;
}

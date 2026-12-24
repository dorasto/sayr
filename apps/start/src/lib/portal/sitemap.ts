/** One `<url>` in a sitemap. */
export interface SitemapEntry {
	loc: string;
	lastmod?: Date | string | null;
}

const XML_ESCAPES: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&apos;",
};

function escapeXml(text: string): string {
	return text.replace(/[&<>"']/g, (char) => XML_ESCAPES[char] ?? char);
}

/** A sitemaps.org `urlset`, with `lastmod` as a date (YYYY-MM-DD) when known. */
export function buildSitemapXml(entries: ReadonlyArray<SitemapEntry>): string {
	const urls = entries.map((entry) => {
		const lastmod = entry.lastmod ? new Date(entry.lastmod) : null;
		const lastmodTag =
			lastmod && !Number.isNaN(lastmod.getTime()) ? `<lastmod>${lastmod.toISOString().slice(0, 10)}</lastmod>` : "";
		return `<url><loc>${escapeXml(entry.loc)}</loc>${lastmodTag}</url>`;
	});
	return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

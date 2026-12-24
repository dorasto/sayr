import { describe, expect, it } from "vitest";
import { buildSitemapXml } from "./sitemap";

describe("buildSitemapXml", () => {
	it("lists urls with dates and escapes them", () => {
		const xml = buildSitemapXml([
			{ loc: "https://acme.sayr.io/" },
			{ loc: "https://acme.sayr.io/kb/a&b", lastmod: "2026-12-24T12:00:00Z" },
			{ loc: "https://acme.sayr.io/1", lastmod: "not a date" },
		]);
		expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
		expect(xml).toContain("<url><loc>https://acme.sayr.io/</loc></url>");
		expect(xml).toContain("<url><loc>https://acme.sayr.io/kb/a&amp;b</loc><lastmod>2026-12-24</lastmod></url>");
		expect(xml).toContain("<url><loc>https://acme.sayr.io/1</loc></url>");
	});
});

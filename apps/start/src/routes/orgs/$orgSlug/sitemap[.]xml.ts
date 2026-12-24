import { db, getOrganizationPublic, getReleases, isPublicKbEnabled } from "@repo/database";
import { getEditionCapabilities } from "@repo/edition";
import { createFileRoute } from "@tanstack/react-router";
import { buildSitemapXml, type SitemapEntry } from "@/lib/portal/sitemap";
import { loadPublicKb } from "@/lib/serverFunctions/publicKnowledgeBaseData";

/** Upper bound on posts listed, well under the 50,000 URLs a sitemap may hold. */
const MAX_POSTS = 10_000;

/**
 * `{org}.sayr.io/sitemap.xml` (SAY-137): every page a signed-out visitor can open on the organization's public page —
 * Feedback, public posts, the Changelog and its releases (not archived), and the public knowledge base when it's on.
 * Not found when the public page is off.
 */
export const Route = createFileRoute("/orgs/$orgSlug/sitemap.xml")({
	server: {
		handlers: {
			GET: async ({ params }) => {
				let slug = params.orgSlug;
				if (!getEditionCapabilities().multiTenantEnabled) {
					const systemOrg = await db.query.organization.findFirst({
						where: (o, { eq }) => eq(o.isSystemOrg, true),
						columns: { slug: true },
					});
					if (systemOrg?.slug) slug = systemOrg.slug;
				}

				const org = await getOrganizationPublic(slug);
				if (!org?.settings?.enablePublicPage) return new Response("Not found", { status: 404 });

				const base = `https://${org.slug}.${import.meta.env.VITE_ROOT_DOMAIN}`;
				const [posts, releases, kb] = await Promise.all([
					db.query.task.findMany({
						where: (t, { and, eq }) => and(eq(t.organizationId, org.id), eq(t.visible, "public")),
						columns: { shortId: true, updatedAt: true },
						orderBy: (t, { desc }) => desc(t.updatedAt),
						limit: MAX_POSTS,
					}),
					getReleases(org.id),
					isPublicKbEnabled(org.settings) ? loadPublicKb(org.id) : null,
				]);

				const entries: SitemapEntry[] = [
					{ loc: `${base}/` },
					{ loc: `${base}/releases` },
					...releases
						.filter((r) => r.status !== "archived")
						.map((r) => ({ loc: `${base}/releases/${r.slug}`, lastmod: r.updatedAt ?? null })),
					...posts.map((p) => ({ loc: `${base}/${p.shortId}`, lastmod: p.updatedAt ?? null })),
				];
				if (kb && kb.collections.length > 0) {
					entries.push({ loc: `${base}/kb` });
					for (const collection of kb.collections) {
						entries.push({ loc: `${base}/kb/${collection.slug}` });
						for (const article of collection.articles) {
							entries.push({ loc: `${base}/kb/${collection.slug}/${article.slug}`, lastmod: article.updatedAt });
						}
					}
				}

				return new Response(buildSitemapXml(entries), {
					headers: {
						"content-type": "application/xml; charset=utf-8",
						"cache-control": "public, max-age=3600",
					},
				});
			},
		},
	},
});

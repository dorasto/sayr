import { getOrganizationPublic, listKbArticles, listKbCollections, listPublicKbArticleTags } from "@repo/database";
import { buildExcerpt } from "@/lib/portal/excerpt";

/*
 * Public knowledge base data (SAY-126), for server code only: the server functions in `publicKnowledgeBase.ts` and the
 * sitemap. Kept out of that file on purpose: a plain exported function there keeps `@repo/database` in the client
 * bundle (only imports used inside a server function's handler are stripped), and the browser then fails on
 * `node:crypto`. Only public-only database functions are used, so private content and drafts are never loaded.
 */

export interface PublicKbTag {
	id: string;
	name: string;
	color: string | null;
}

export interface PublicKbArticleSummary {
	id: string;
	title: string;
	slug: string;
	excerpt: string;
	/** When the live version was last published (ISO). */
	updatedAt: string;
	tags: PublicKbTag[];
}

export interface PublicKbCollection {
	id: string;
	name: string;
	slug: string;
	description: string | null;
	articles: PublicKbArticleSummary[];
}

export interface PublicKbOrg {
	name: string;
	slug: string;
	logo: string | null;
}

/** The organization, when its public page and public knowledge base are both on. */
export async function getPublicKbOrg(slug: string) {
	const org = await getOrganizationPublic(slug);
	if (!org?.settings?.enablePublicPage || !org.settings.publicKnowledgeBase) return null;
	return org;
}

/** Public collections that have public articles, in admin order, with their articles and every tag in use. */
export async function loadPublicKb(orgId: string): Promise<{ collections: PublicKbCollection[]; tags: PublicKbTag[] }> {
	const [collections, articles] = await Promise.all([
		listKbCollections(orgId, { publicOnly: true }),
		listKbArticles(orgId, { publicOnly: true }),
	]);
	const tagRows = await listPublicKbArticleTags(
		orgId,
		articles.map((a) => a.id)
	);

	const tagsByArticle = new Map<string, PublicKbTag[]>();
	const tagsInUse = new Map<string, PublicKbTag>();
	for (const { articleId, ...tag } of tagRows) {
		const list = tagsByArticle.get(articleId) ?? [];
		list.push(tag);
		tagsByArticle.set(articleId, list);
		tagsInUse.set(tag.id, tag);
	}

	const articlesByCollection = new Map<string, PublicKbArticleSummary[]>();
	for (const article of articles) {
		const list = articlesByCollection.get(article.collectionId) ?? [];
		list.push({
			id: article.id,
			title: article.title,
			slug: article.slug,
			excerpt: buildExcerpt(article.publishedContent, 160),
			updatedAt: (article.publishedAt ?? new Date()).toISOString(),
			tags: tagsByArticle.get(article.id) ?? [],
		});
		articlesByCollection.set(article.collectionId, list);
	}

	return {
		collections: collections
			.map((c) => ({
				id: c.id,
				name: c.name,
				slug: c.slug,
				description: c.description,
				articles: articlesByCollection.get(c.id) ?? [],
			}))
			.filter((c) => c.articles.length > 0),
		tags: [...tagsInUse.values()].sort((a, b) => a.name.localeCompare(b.name)),
	};
}

import { getKbArticle, getOrganizationPublicById, isKbArticlePublic } from "@repo/database";
import { createServerFn } from "@tanstack/react-start";

/** `/{orgId}/kb/{collectionId}/{articleId}`: the admin article page. */
const ADMIN_KB_ARTICLE_PATH = /^\/[^/]+\/kb\/[^/]+\/([^/]+)\/?$/;

/** Whether `pathname` is an admin page that might have a public page to send visitors to. */
export function mayHavePublicPage(pathname: string): boolean {
	return ADMIN_KB_ARTICLE_PATH.test(pathname);
}

/**
 * The public page for an admin URL, for visitors who can't open the admin page (logged out, or not in the org), so a
 * shared admin link still lands somewhere useful (SAY-126). Only knowledge base articles so far; tasks and releases
 * could be added here. Returns a URL only for content readers can already see, so it reveals nothing private.
 */
export const getAdminPublicRedirect = createServerFn({ method: "GET" })
	.validator((data: { orgId: string; pathname: string }) => data)
	.handler(async ({ data }): Promise<{ url: string | null }> => {
		const articleId = data.pathname.match(ADMIN_KB_ARTICLE_PATH)?.[1];
		if (!articleId) return { url: null };

		const org = await getOrganizationPublicById(data.orgId);
		if (!org?.settings?.enablePublicPage || !org.settings.publicKnowledgeBase) return { url: null };

		const article = await getKbArticle(org.id, articleId);
		if (!article || !isKbArticlePublic(article)) return { url: null };

		return {
			url: `https://${org.slug}.${import.meta.env.VITE_ROOT_DOMAIN}/kb/${article.collection.slug}/${article.slug}`,
		};
	});

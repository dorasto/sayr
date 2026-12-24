import {
	getPublicKbArticleBySlug,
	resolveKbSlugRedirect,
	searchKbArticles,
} from "@repo/database";
import { createServerFn } from "@tanstack/react-start";
import type { NodeJSON } from "prosekit/core";
import type { KbHeading } from "@/lib/portal/kb";
import { prosekitArticleFromJSON } from "@/lib/prosekit-ssr";
import { extractTextContent } from "@/lib/util";
import {
	getPublicKbOrg,
	loadPublicKb,
	type PublicKbArticleSummary,
	type PublicKbCollection,
	type PublicKbOrg,
	type PublicKbTag,
} from "./publicKnowledgeBaseData";

/*
 * Server-side reads for the public knowledge base (SAY-126). Everything goes through the database's public-only
 * functions (`listKbArticles({ publicOnly })`, `getPublicKbArticleBySlug`, `listPublicKbArticleTags`), so private
 * collections, private articles, private tags and drafts are never loaded here. Nothing is served when the org's
 * public page or public knowledge base is off.
 */

export type {
	PublicKbArticleSummary,
	PublicKbCollection,
	PublicKbOrg,
	PublicKbTag,
} from "./publicKnowledgeBaseData";

function toPublicKbOrg(org: { name: string; slug: string; logo: string | null }): PublicKbOrg {
	return { name: org.name, slug: org.slug, logo: org.logo };
}

/**
 * The knowledge base home and collection pages. With `collectionSlug`, also says where an old collection slug now
 * points (`collectionRedirect`), only when that collection is public.
 */
export const fetchPublicKbIndex = createServerFn({ method: "GET" })
	.validator((data: { slug: string; collectionSlug?: string }) => data)
	.handler(async ({ data }) => {
		const org = await getPublicKbOrg(data.slug);
		if (!org) return { org: null, collections: [], tags: [], collectionRedirect: null };

		const { collections, tags } = await loadPublicKb(org.id);
		let collectionRedirect: string | null = null;
		if (data.collectionSlug && !collections.some((c) => c.slug === data.collectionSlug)) {
			const target = await resolveKbSlugRedirect(org.id, "collection", data.collectionSlug);
			if (target && collections.some((c) => c.slug === target)) collectionRedirect = target;
		}
		return { org: toPublicKbOrg(org), collections, tags, collectionRedirect };
	});

export type PublicKbArticleResult =
	| { kind: "notFound"; org: PublicKbOrg | null }
	| { kind: "redirect"; collectionSlug: string; articleSlug: string }
	| {
			kind: "article";
			org: PublicKbOrg;
			article: {
				id: string;
				title: string;
				slug: string;
				updatedAt: string;
				html: string;
				headings: KbHeading[];
				/** Plain-text opening, for the page description. */
				description: string;
				tags: PublicKbTag[];
			};
			collection: Omit<PublicKbCollection, "articles">;
			/** The collection's articles, in order (this one included). */
			siblings: PublicKbArticleSummary[];
	  };

/**
 * A public article by its slug (slugs are unique in the org, so the collection in the URL is only checked, not used to
 * find it). Answers with a redirect when the URL's collection is wrong or the slug was renamed.
 */
export const fetchPublicKbArticle = createServerFn({ method: "GET" })
	.validator((data: { slug: string; collectionSlug: string; articleSlug: string }) => data)
	.handler(async ({ data }): Promise<PublicKbArticleResult> => {
		const org = await getPublicKbOrg(data.slug);
		if (!org) return { kind: "notFound", org: null };

		const article = await getPublicKbArticleBySlug(org.id, data.articleSlug);
		if (!article) {
			const target = await resolveKbSlugRedirect(org.id, "article", data.articleSlug);
			const moved = target ? await getPublicKbArticleBySlug(org.id, target) : null;
			if (moved) return { kind: "redirect", collectionSlug: moved.collection.slug, articleSlug: moved.slug };
			return { kind: "notFound", org: toPublicKbOrg(org) };
		}
		if (article.collection.slug !== data.collectionSlug) {
			return { kind: "redirect", collectionSlug: article.collection.slug, articleSlug: article.slug };
		}

		const content = article.publishedContent as NodeJSON | null;
		const { html, headings } = prosekitArticleFromJSON(content);
		const { collections } = await loadPublicKb(org.id);
		const collection = collections.find((c) => c.id === article.collectionId);
		const siblings = collection?.articles ?? [];

		return {
			kind: "article",
			org: toPublicKbOrg(org),
			article: {
				id: article.id,
				title: article.title,
				slug: article.slug,
				updatedAt: (article.publishedAt ?? new Date()).toISOString(),
				html,
				headings,
				description: extractTextContent(content).replace(/\s+/g, " ").trim().slice(0, 160),
				tags: siblings.find((a) => a.id === article.id)?.tags ?? [],
			},
			collection: {
				id: article.collection.id,
				name: article.collection.name,
				slug: article.collection.slug,
				description: article.collection.description,
			},
			siblings,
		};
	});

/** A public knowledge base search hit. */
export interface PublicKbSearchHit {
	id: string;
	title: string;
	slug: string;
	collection: { id: string; name: string; slug: string };
	/** Published text around the match, or null. */
	snippet: string | null;
}

/** Most hits a public search returns. */
export const PUBLIC_KB_SEARCH_LIMIT = 10;

/**
 * Searches the org's public articles (published text only; see `searchKbArticles`), optionally within one collection
 * or tag. Empty when the public knowledge base is off or the query has fewer than 2 characters.
 */
export const searchPublicKb = createServerFn({ method: "GET" })
	.validator((data: { slug: string; q: string; collectionId?: string; tagId?: string }) => data)
	.handler(async ({ data }): Promise<PublicKbSearchHit[]> => {
		if (data.q.trim().length < 2) return [];
		const org = await getPublicKbOrg(data.slug);
		if (!org) return [];
		const hits = await searchKbArticles(data.q, {
			scope: "public",
			orgId: org.id,
			collectionId: data.collectionId,
			tagId: data.tagId,
			limit: PUBLIC_KB_SEARCH_LIMIT,
		});
		return hits.map((hit) => ({
			id: hit.id,
			title: hit.title,
			slug: hit.slug,
			collection: { id: hit.collection.id, name: hit.collection.name, slug: hit.collection.slug },
			snippet: hit.snippet,
		}));
	});

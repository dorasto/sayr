import {
	getOrganizationPublic,
	getPublicKbArticleBySlug,
	isPublicKbEnabled,
	listPublicKbArticlesPage,
	listPublicKbArticleTags,
	listPublicKbCollections,
	listPublicKbTags,
	resolveKbSlugRedirect,
	searchKbArticles,
} from "@repo/database";
import { type Context, Hono } from "hono";
import { resolver } from "hono-openapi";
import z from "zod";
import type { AppEnv } from "@/index";
import { getClientIP } from "@/util";
import { checkFixedWindowRateLimit } from "../../../../lib/rateLimit";
import { describeOkNotFound } from "../../../../openapi/helpers";
import {
	ApiErrorResponse,
	ApiPaginatedResponse,
	errorResponse,
	paginatedSuccessResponse,
	successResponse,
} from "../../../../responses";
import {
	type PublicKbTag,
	publicKbArticleUrl,
	toPublicApiKbArticle,
	toPublicApiKbArticleSummary,
	toPublicApiKbCollection,
	toPublicApiKbTagWithCount,
} from "./serialize";

/*
 * Public knowledge base API (SAY-129): what an organization's public help center shows, for its own site. No API key.
 *
 * - Only orgs with the public page AND the public knowledge base on (`isPublicKbEnabled`), as the portal pages.
 * - Only published, public articles in public collections, and public tags (the `listPublicKb*` / public-scope
 *   functions in @repo/database). Never drafts, feedback, private tags or authors.
 * - Responses may be cached for 60 seconds, and a cache may then serve them for up to 5 more minutes while it refetches
 *   (`KB_CACHE_CONTROL`), so an article made private can stay visible for up to about 6 minutes. Rate limited per IP
 *   (`KB_RATE_LIMIT` a minute).
 */

export const apiPublicKbV1 = new Hono<AppEnv>();

const KB_RATE_LIMIT = 120;
const KB_CACHE_CONTROL = "public, max-age=60, stale-while-revalidate=300";
const KB_ARTICLES_DEFAULT_LIMIT = 20;
const KB_ARTICLES_MAX_LIMIT = 50;
const KB_SEARCH_DEFAULT_LIMIT = 10;
const KB_SEARCH_MAX_LIMIT = 50;

apiPublicKbV1.use("/organization/:org_slug/kb/*", async (c, next) => {
	const limit = await checkFixedWindowRateLimit(`kb:public-api:${getClientIP(c.req.raw)}`, KB_RATE_LIMIT);
	if (!limit.allowed) {
		c.header("Retry-After", String(limit.retryAfterSeconds ?? 60));
		return c.json(errorResponse("Too many requests", "Try again in a minute."), 429);
	}
	await next();
	if (c.res.status === 200) c.header("Cache-Control", KB_CACHE_CONTROL);
});

const rateLimitedResponse = {
	429: {
		description: "Too many requests from this IP address. Retry after the number of seconds in `Retry-After`.",
		content: { "application/json": { schema: resolver(ApiErrorResponse) } },
	},
};

const invalidResponse = {
	400: {
		description: "Invalid query parameter",
		content: { "application/json": { schema: resolver(ApiErrorResponse) } },
	},
};

const orgSlugParam = { name: "org_slug", in: "path", required: true, schema: { type: "string" } };

/** The org, if its public knowledge base is on; otherwise the 404 to return. */
async function findKbOrg(c: Context<AppEnv>) {
	const org = await getOrganizationPublic(c.req.param("org_slug") ?? "");
	if (!org) return { error: c.json(errorResponse("Organization not found"), 404) };
	if (!isPublicKbEnabled(org.settings)) {
		return { error: c.json(errorResponse("Knowledge base not available"), 404) };
	}
	return { org };
}

/** Public tags per article, for the given articles. */
async function tagsByArticle(orgId: string, articleIds: string[]) {
	const map = new Map<string, PublicKbTag[]>();
	for (const row of await listPublicKbArticleTags(orgId, articleIds)) {
		const list = map.get(row.articleId) ?? [];
		list.push({ id: row.id, name: row.name, color: row.color });
		map.set(row.articleId, list);
	}
	return map;
}

/** A positive whole number from a query value, `fallback` when absent, or null when invalid. */
function positiveInt(value: string | undefined, fallback: number): number | null {
	if (value === undefined || value === "") return fallback;
	const n = Number(value);
	return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

// ─── Schemas ─────────────────────────────────────────────────────────────────

const KbTagAPISchema = z.object({
	id: z.string().describe("Tag ID"),
	name: z.string().describe("Tag name"),
	color: z.string().nullable().describe("Tag colour (hex)"),
});

const KbCollectionAPISchema = z.object({
	id: z.string().describe("Collection ID"),
	name: z.string().describe("Collection name"),
	slug: z.string().describe("Collection slug used in URLs"),
	description: z.string().nullable().describe("Collection description"),
	articleCount: z.number().describe("Number of public articles in the collection"),
	url: z.string().describe("URL of the collection on the organization's public portal"),
});

const KbArticleSummaryAPISchema = z.object({
	id: z.string().describe("Article ID"),
	title: z.string().describe("Article title"),
	slug: z.string().describe("Article slug used in URLs (unique in the organization)"),
	excerpt: z.string().describe("Plain-text excerpt of the article, up to about 160 characters"),
	collection: z
		.object({ id: z.string(), name: z.string(), slug: z.string() })
		.describe("The collection the article is in"),
	tags: KbTagAPISchema.array().describe("Public tags on the article, by name"),
	version: z.number().describe("Published version number"),
	publishedAt: z.string().nullable().describe("When the current version was published, in ISO format"),
	url: z.string().describe("URL of the article on the organization's public portal"),
});

const KbArticleAPISchema = KbArticleSummaryAPISchema.extend({
	content: z.any().nullable().describe("Published content in ProseKit JSON format"),
	contentHtml: z.string().describe("Published content rendered as HTML, with unsafe links and media removed"),
	contentMarkdown: z
		.string()
		.describe(
			"Published content rendered as Markdown. Text is kept as written, so sanitize the result if your Markdown renderer allows raw HTML"
		),
});

const KbSearchHitAPISchema = z.object({
	id: z.string().describe("Article ID"),
	title: z.string().describe("Article title"),
	slug: z.string().describe("Article slug"),
	collection: z.object({ id: z.string(), name: z.string(), slug: z.string() }),
	snippet: z.string().nullable().describe("Plain text around the first match, or null"),
	url: z.string().describe("URL of the article on the organization's public portal"),
});

// ─── Routes ──────────────────────────────────────────────────────────────────

/** GET /organization/:org_slug/kb/collections — public collections that have public articles, in order. */
apiPublicKbV1.get(
	"/organization/:org_slug/kb/collections",
	describeOkNotFound({
		summary: "List Knowledge Base Collections",
		description:
			"The organization's public knowledge base collections that have at least one published, public article, in the order the organization set. Cached for up to 60 seconds, then may be served stale for up to 5 minutes while it refreshes.",
		dataSchema: KbCollectionAPISchema.array(),
		parameters: [orgSlugParam],
		tags: ["Knowledge base"],
		extraResponses: rateLimitedResponse,
	}),
	async (c) => {
		const found = await findKbOrg(c);
		if (found.error) return found.error;
		const { org } = found;
		const collections = await listPublicKbCollections(org.id);
		return c.json(successResponse(collections.map((collection) => toPublicApiKbCollection(collection, org.slug))));
	}
);

/** GET /organization/:org_slug/kb/tags — public tags that at least one public article has. */
apiPublicKbV1.get(
	"/organization/:org_slug/kb/tags",
	describeOkNotFound({
		summary: "List Knowledge Base Tags",
		description:
			"Public tags used by at least one published, public article, by name, with how many articles have each. Cached for up to 60 seconds, then may be served stale for up to 5 minutes while it refreshes.",
		dataSchema: KbTagAPISchema.extend({
			articleCount: z.number().describe("Number of public articles with this tag"),
		}).array(),
		parameters: [orgSlugParam],
		tags: ["Knowledge base"],
		extraResponses: rateLimitedResponse,
	}),
	async (c) => {
		const found = await findKbOrg(c);
		if (found.error) return found.error;
		return c.json(successResponse((await listPublicKbTags(found.org.id)).map(toPublicApiKbTagWithCount)));
	}
);

/** GET /organization/:org_slug/kb/articles — paginated public articles, optionally by collection and/or tag. */
apiPublicKbV1.get(
	"/organization/:org_slug/kb/articles",
	describeOkNotFound({
		summary: "List Knowledge Base Articles",
		description:
			"Published, public articles without their content, in the order the public knowledge base shows them (by collection, then article). Like the tasks list, `pagination` sits next to `data`. Cached for up to 60 seconds, then may be served stale for up to 5 minutes while it refreshes.",
		dataSchema: KbArticleSummaryAPISchema.array(),
		parameters: [
			orgSlugParam,
			{
				name: "collection",
				in: "query",
				required: false,
				schema: { type: "string" },
				description: "Only articles in this collection (its slug)",
			},
			{
				name: "tag",
				in: "query",
				required: false,
				schema: { type: "string" },
				description: "Only articles with this tag (its ID)",
			},
			{
				name: "limit",
				in: "query",
				required: false,
				schema: { type: "integer", minimum: 1, maximum: KB_ARTICLES_MAX_LIMIT, default: KB_ARTICLES_DEFAULT_LIMIT },
				description: "Articles per page",
			},
			{
				name: "page",
				in: "query",
				required: false,
				schema: { type: "integer", minimum: 1, default: 1 },
				description: "Page number (starting from 1)",
			},
		],
		tags: ["Knowledge base"],
		extraResponses: {
			// Replaces the plain 200 so the docs show `pagination` next to `data`.
			200: {
				description: "Paginated list",
				content: { "application/json": { schema: resolver(ApiPaginatedResponse(KbArticleSummaryAPISchema)) } },
			},
			...invalidResponse,
			...rateLimitedResponse,
		},
	}),
	async (c) => {
		const found = await findKbOrg(c);
		if (found.error) return found.error;
		const { org } = found;

		const page = positiveInt(c.req.query("page"), 1);
		const limit = positiveInt(c.req.query("limit"), KB_ARTICLES_DEFAULT_LIMIT);
		if (page === null) return c.json(errorResponse("Invalid page", "`page` must be a whole number from 1"), 400);
		if (limit === null || limit > KB_ARTICLES_MAX_LIMIT) {
			return c.json(
				errorResponse("Invalid limit", `\`limit\` must be a whole number from 1 to ${KB_ARTICLES_MAX_LIMIT}`),
				400
			);
		}

		let collectionId: string | undefined;
		const collectionSlug = c.req.query("collection");
		if (collectionSlug) {
			const collection = (await listPublicKbCollections(org.id)).find((item) => item.slug === collectionSlug);
			// An unknown or private collection simply has no public articles.
			if (!collection) {
				return c.json(paginatedSuccessResponse([], { limit, page, totalPages: 0, totalItems: 0, hasMore: false }));
			}
			collectionId = collection.id;
		}

		const { rows, total } = await listPublicKbArticlesPage(org.id, {
			collectionId,
			tagId: c.req.query("tag") || undefined,
			page,
			limit,
		});
		const tags = await tagsByArticle(
			org.id,
			rows.map((row) => row.id)
		);
		const totalPages = Math.ceil(total / limit);
		return c.json(
			paginatedSuccessResponse(
				rows.map((row) => toPublicApiKbArticleSummary(row, org.slug, tags.get(row.id) ?? [])),
				{ limit, page, totalPages, totalItems: total, hasMore: page < totalPages }
			)
		);
	}
);

/** GET /organization/:org_slug/kb/search?q= — full-text search over public articles. */
apiPublicKbV1.get(
	"/organization/:org_slug/kb/search",
	describeOkNotFound({
		summary: "Search Knowledge Base",
		description:
			"Searches the titles, published text and public tags of public articles, best match first. A query under 2 characters returns no results. Cached for up to 60 seconds, then may be served stale for up to 5 minutes while it refreshes.",
		dataSchema: KbSearchHitAPISchema.array(),
		parameters: [
			orgSlugParam,
			{ name: "q", in: "query", required: true, schema: { type: "string" }, description: "Search text" },
			{
				name: "collection",
				in: "query",
				required: false,
				schema: { type: "string" },
				description: "Only search this collection (its slug)",
			},
			{
				name: "tag",
				in: "query",
				required: false,
				schema: { type: "string" },
				description: "Only search articles with this tag (its ID)",
			},
			{
				name: "limit",
				in: "query",
				required: false,
				schema: { type: "integer", minimum: 1, maximum: KB_SEARCH_MAX_LIMIT, default: KB_SEARCH_DEFAULT_LIMIT },
				description: "Most results to return",
			},
		],
		tags: ["Knowledge base"],
		extraResponses: { ...invalidResponse, ...rateLimitedResponse },
	}),
	async (c) => {
		const found = await findKbOrg(c);
		if (found.error) return found.error;
		const { org } = found;

		const limit = positiveInt(c.req.query("limit"), KB_SEARCH_DEFAULT_LIMIT);
		if (limit === null || limit > KB_SEARCH_MAX_LIMIT) {
			return c.json(
				errorResponse("Invalid limit", `\`limit\` must be a whole number from 1 to ${KB_SEARCH_MAX_LIMIT}`),
				400
			);
		}
		const q = c.req.query("q") ?? "";
		if (q.trim().length < 2) return c.json(successResponse([]));

		let collectionId: string | undefined;
		const collectionSlug = c.req.query("collection");
		if (collectionSlug) {
			const collection = (await listPublicKbCollections(org.id)).find((item) => item.slug === collectionSlug);
			if (!collection) return c.json(successResponse([]));
			collectionId = collection.id;
		}

		const hits = await searchKbArticles(q, {
			scope: "public",
			orgId: org.id,
			collectionId,
			tagId: c.req.query("tag") || undefined,
			limit,
		});
		return c.json(
			successResponse(
				hits.map((hit) => ({
					id: hit.id,
					title: hit.title,
					slug: hit.slug,
					collection: { id: hit.collection.id, name: hit.collection.name, slug: hit.collection.slug },
					snippet: hit.snippet,
					url: publicKbArticleUrl(org.slug, hit.collection.slug, hit.slug),
				}))
			)
		);
	}
);

/**
 * GET /organization/:org_slug/kb/articles/:article_slug — one public article with its content. An old slug resolves
 * to the article's current one (the reply's `slug`), but only if that article is public.
 */
apiPublicKbV1.get(
	"/organization/:org_slug/kb/articles/:article_slug",
	describeOkNotFound({
		summary: "Get Knowledge Base Article",
		description:
			"A published, public article with its content as ProseKit JSON, HTML and Markdown. An old slug (from before the article was renamed) returns the article too; compare the returned `slug` with the one requested to update links. Cached for up to 60 seconds, then may be served stale for up to 5 minutes while it refreshes.",
		dataSchema: KbArticleAPISchema,
		parameters: [
			orgSlugParam,
			{ name: "article_slug", in: "path", required: true, schema: { type: "string" }, description: "Article slug" },
		],
		tags: ["Knowledge base"],
		extraResponses: rateLimitedResponse,
	}),
	async (c) => {
		const found = await findKbOrg(c);
		if (found.error) return found.error;
		const { org } = found;
		const requested = c.req.param("article_slug");

		let article = await getPublicKbArticleBySlug(org.id, requested);
		if (!article) {
			// Old slug: follow the redirect, then check the target is public (a redirect never reveals a hidden article).
			const current = await resolveKbSlugRedirect(org.id, "article", requested);
			if (current) article = await getPublicKbArticleBySlug(org.id, current);
		}
		if (!article) return c.json(errorResponse("Article not found"), 404);

		const tags = await tagsByArticle(org.id, [article.id]);
		return c.json(successResponse(toPublicApiKbArticle(article, org.slug, tags.get(article.id) ?? [])));
	}
);

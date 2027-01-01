import { extractMediaUrls } from "@repo/util";
import { and, asc, desc, eq, inArray, isNotNull, isNull, notExists, or, type SQL, sql } from "drizzle-orm";
import type { NodeJSON } from "../../schema";
import { db, schema } from "..";
import { kbContainsPattern, normalizeKbSearchText, toKbTsQuery } from "./knowledgeBaseSearch";

export * from "./knowledgeBaseSearch";
export * from "./knowledgeBaseVisibility";

/*
 * Knowledge base reads and writes (SAY-117). Callers check permissions and plan limits; these functions keep the
 * data consistent (slugs, redirects, draft revisions, versions, change log).
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = typeof db | Tx;

// ─── Visibility ──────────────────────────────────────────────────────────────

/**
 * SQL form of `isKbArticlePublic`: published, public, and in a public collection. Use in any query that serves
 * articles to the public (it joins nothing itself; the query must join `kb_collection` on the article's collection).
 */
export function kbArticlePublicWhere(): SQL {
	return and(
		isNotNull(schema.kbArticle.publishedAt),
		eq(schema.kbArticle.visible, "public"),
		eq(schema.kbCollection.visible, "public")
	) as SQL;
}

// ─── Plan usage ──────────────────────────────────────────────────────────────

/**
 * Collections and articles an organization has (private and unpublished included), for the plan limit check
 * `checkKnowledgeBaseWrite` from `@repo/edition` (SAY-119). Pass `executor` to count inside the transaction that
 * does the write.
 */
export async function getKbUsage(orgId: string, executor: Executor = db) {
	const [[collections], [articles]] = await Promise.all([
		executor
			.select({ count: sql<number>`count(*)::int` })
			.from(schema.kbCollection)
			.where(eq(schema.kbCollection.organizationId, orgId)),
		executor
			.select({ count: sql<number>`count(*)::int` })
			.from(schema.kbArticle)
			.where(eq(schema.kbArticle.organizationId, orgId)),
	]);
	return { collections: collections?.count ?? 0, articles: articles?.count ?? 0 };
}

// ─── Collections ─────────────────────────────────────────────────────────────

export async function listKbCollections(orgId: string, opts: { publicOnly?: boolean } = {}) {
	return db.query.kbCollection.findMany({
		where: and(
			eq(schema.kbCollection.organizationId, orgId),
			opts.publicOnly ? eq(schema.kbCollection.visible, "public") : undefined
		),
		orderBy: [asc(schema.kbCollection.position), asc(schema.kbCollection.createdAt)],
	});
}

export async function getKbCollection(orgId: string, collectionId: string) {
	return (
		(await db.query.kbCollection.findFirst({
			where: and(eq(schema.kbCollection.organizationId, orgId), eq(schema.kbCollection.id, collectionId)),
		})) ?? null
	);
}

export async function getKbCollectionBySlug(orgId: string, slug: string) {
	return (
		(await db.query.kbCollection.findFirst({
			where: and(eq(schema.kbCollection.organizationId, orgId), eq(schema.kbCollection.slug, slug)),
		})) ?? null
	);
}

export async function createKbCollection(input: {
	organizationId: string;
	name: string;
	slug: string;
	description?: string | null;
	visible?: schema.kbCollectionType["visible"];
	position?: number;
	createdBy: string | null;
}) {
	return db.transaction(async (tx) => {
		await clearKbRedirect(tx, input.organizationId, "collection", input.slug);
		const [row] = await tx.insert(schema.kbCollection).values(input).returning();
		return row;
	});
}

export async function updateKbCollection(
	orgId: string,
	collectionId: string,
	patch: Partial<Pick<schema.kbCollectionType, "name" | "slug" | "description" | "visible" | "position">>
) {
	return db.transaction(async (tx) => {
		const current = await tx.query.kbCollection.findFirst({
			where: and(eq(schema.kbCollection.organizationId, orgId), eq(schema.kbCollection.id, collectionId)),
		});
		if (!current) return null;

		if (patch.slug !== undefined && patch.slug !== current.slug) {
			await clearKbRedirect(tx, orgId, "collection", patch.slug);
			await tx
				.insert(schema.kbSlugRedirect)
				.values({ organizationId: orgId, kind: "collection", fromSlug: current.slug, collectionId })
				.onConflictDoUpdate({
					target: [
						schema.kbSlugRedirect.organizationId,
						schema.kbSlugRedirect.kind,
						schema.kbSlugRedirect.fromSlug,
					],
					set: { collectionId, articleId: null, createdAt: new Date() },
				});
		}

		const [row] = await tx
			.update(schema.kbCollection)
			.set({ ...patch, updatedAt: new Date() })
			.where(eq(schema.kbCollection.id, collectionId))
			.returning();
		return row ?? null;
	});
}

/**
 * Deletes an empty collection. Returns `"not_empty"` while it still has articles: articles always belong to a
 * collection, so they must be moved or deleted first.
 */
export async function deleteKbCollection(
	orgId: string,
	collectionId: string
): Promise<"deleted" | "not_found" | "not_empty"> {
	const [articleCount] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(schema.kbArticle)
		.where(eq(schema.kbArticle.collectionId, collectionId));
	if ((articleCount?.count ?? 0) > 0) return "not_empty";

	const deleted = await db
		.delete(schema.kbCollection)
		.where(and(eq(schema.kbCollection.organizationId, orgId), eq(schema.kbCollection.id, collectionId)))
		.returning({ id: schema.kbCollection.id });
	return deleted.length ? "deleted" : "not_found";
}

// ─── Articles ────────────────────────────────────────────────────────────────

export async function listKbArticles(
	orgId: string,
	opts: { collectionId?: string; publicOnly?: boolean } = {}
): Promise<(schema.kbArticleType & { collection: schema.kbCollectionType })[]> {
	const rows = await db
		.select({ article: schema.kbArticle, collection: schema.kbCollection })
		.from(schema.kbArticle)
		.innerJoin(schema.kbCollection, eq(schema.kbCollection.id, schema.kbArticle.collectionId))
		.where(
			and(
				eq(schema.kbArticle.organizationId, orgId),
				opts.collectionId ? eq(schema.kbArticle.collectionId, opts.collectionId) : undefined,
				opts.publicOnly ? kbArticlePublicWhere() : undefined
			)
		)
		.orderBy(asc(schema.kbCollection.position), asc(schema.kbArticle.position), asc(schema.kbArticle.createdAt));
	return rows.map((r) => ({ ...r.article, collection: r.collection }));
}

/** An article as the admin list shows it (SAY-120): no content, plus tags, author and the unpublished-changes flag. */
export type KbAdminArticle = Omit<schema.kbArticleType, "publishedContent" | "searchVector"> & {
	tags: Pick<schema.kbTagType, "id" | "name" | "color" | "visible">[];
	author: { id: string; name: string; displayName: string | null; image: string | null } | null;
	draftUpdatedAt: Date | null;
	/** Published, and the draft has been saved since. */
	hasUnpublishedChanges: boolean;
	/** Readers' "Was this helpful?" votes (SAY-128). */
	votes: { up: number; down: number };
};

type KbVoteCounts = KbAdminArticle["votes"];

/** Up and down vote counts per article, for the given articles or the whole organization. */
async function getKbVoteCountsByArticle(orgId: string, articleIds?: string[]) {
	const rows = await db
		.select({
			articleId: schema.kbArticleFeedback.articleId,
			up: sql<number>`count(*) filter (where ${schema.kbArticleFeedback.direction} = 'up')::int`,
			down: sql<number>`count(*) filter (where ${schema.kbArticleFeedback.direction} = 'down')::int`,
		})
		.from(schema.kbArticleFeedback)
		.where(
			and(
				eq(schema.kbArticleFeedback.organizationId, orgId),
				articleIds ? inArray(schema.kbArticleFeedback.articleId, articleIds) : undefined
			)
		)
		.groupBy(schema.kbArticleFeedback.articleId);
	return new Map<string, KbVoteCounts>(rows.map((r) => [r.articleId, { up: r.up, down: r.down }]));
}

const NO_VOTES: KbVoteCounts = { up: 0, down: 0 };

const adminArticleQuery = {
	columns: { publishedContent: false, searchVector: false },
	with: {
		tags: { with: { tag: { columns: { id: true, name: true, color: true, visible: true } } } },
		author: { columns: { id: true, name: true, displayName: true, image: true } },
		draft: { columns: { updatedAt: true } },
	},
} as const;

function toAdminArticle(
	row: NonNullable<Awaited<ReturnType<typeof db.query.kbArticle.findFirst<typeof adminArticleQuery>>>>,
	votes: Map<string, KbVoteCounts>
): KbAdminArticle {
	const { tags, draft, author, ...article } = row;
	const draftUpdatedAt = draft?.updatedAt ?? null;
	return {
		...article,
		tags: tags.map((t) => t.tag),
		author: author ?? null,
		draftUpdatedAt,
		hasUnpublishedChanges: !!(article.publishedAt && draftUpdatedAt && draftUpdatedAt > article.publishedAt),
		votes: votes.get(article.id) ?? NO_VOTES,
	};
}

/** Every article in the organization for the admin list, ordered by collection position then article position. */
export async function listKbArticlesForAdmin(orgId: string): Promise<KbAdminArticle[]> {
	const rows = await db.query.kbArticle.findMany({
		...adminArticleQuery,
		where: eq(schema.kbArticle.organizationId, orgId),
		orderBy: [asc(schema.kbArticle.position), asc(schema.kbArticle.createdAt)],
	});
	const votes = await getKbVoteCountsByArticle(orgId);
	return rows.map((row) => toAdminArticle(row, votes));
}

/** One article in the admin list shape, or null. */
export async function getKbAdminArticle(orgId: string, articleId: string): Promise<KbAdminArticle | null> {
	const row = await db.query.kbArticle.findFirst({
		...adminArticleQuery,
		where: and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.id, articleId)),
	});
	if (!row) return null;
	return toAdminArticle(row, await getKbVoteCountsByArticle(orgId, [articleId]));
}

/** Admin list rows for the given articles, in the order given (ids not in the organization are skipped). */
export async function getKbAdminArticles(orgId: string, articleIds: string[]): Promise<KbAdminArticle[]> {
	if (!articleIds.length) return [];
	const rows = await db.query.kbArticle.findMany({
		...adminArticleQuery,
		where: and(eq(schema.kbArticle.organizationId, orgId), inArray(schema.kbArticle.id, articleIds)),
	});
	const votes = await getKbVoteCountsByArticle(orgId, articleIds);
	const byId = new Map(rows.map((r) => [r.id, toAdminArticle(r, votes)]));
	return articleIds.flatMap((id) => byId.get(id) ?? []);
}

/**
 * Sets collection positions to the order of `orderedIds` (0, 1, 2…). Ids must be exactly the organization's
 * collections; returns false (and changes nothing) otherwise.
 */
export async function reorderKbCollections(orgId: string, orderedIds: string[]): Promise<boolean> {
	return db.transaction(async (tx) => {
		const existing = await tx.query.kbCollection.findMany({
			where: eq(schema.kbCollection.organizationId, orgId),
			columns: { id: true },
		});
		if (
			!sameIdSet(
				existing.map((c) => c.id),
				orderedIds
			)
		)
			return false;
		for (const [position, id] of orderedIds.entries()) {
			await tx.update(schema.kbCollection).set({ position }).where(eq(schema.kbCollection.id, id));
		}
		return true;
	});
}

/**
 * Sets article positions within a collection to the order of `orderedIds`. Ids must be exactly the collection's
 * articles; returns false (and changes nothing) otherwise.
 */
export async function reorderKbArticles(orgId: string, collectionId: string, orderedIds: string[]): Promise<boolean> {
	return db.transaction(async (tx) => {
		const existing = await tx.query.kbArticle.findMany({
			where: and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.collectionId, collectionId)),
			columns: { id: true },
		});
		if (
			!sameIdSet(
				existing.map((a) => a.id),
				orderedIds
			)
		)
			return false;
		for (const [position, id] of orderedIds.entries()) {
			await tx.update(schema.kbArticle).set({ position }).where(eq(schema.kbArticle.id, id));
		}
		return true;
	});
}

/** Next position at the end of the organization's collections, or of one collection's articles. */
export async function nextKbPosition(orgId: string, collectionId?: string): Promise<number> {
	const [row] = collectionId
		? await db
				.select({ max: sql<number | null>`max(${schema.kbArticle.position})` })
				.from(schema.kbArticle)
				.where(and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.collectionId, collectionId)))
		: await db
				.select({ max: sql<number | null>`max(${schema.kbCollection.position})` })
				.from(schema.kbCollection)
				.where(eq(schema.kbCollection.organizationId, orgId));
	return row?.max == null ? 0 : row.max + 1;
}

/** Whether a slug is free for a new or renamed collection/article (excluding `exceptId`). */
export async function isKbSlugTaken(
	orgId: string,
	kind: "collection" | "article",
	slug: string,
	exceptId?: string
): Promise<boolean> {
	const table = kind === "collection" ? schema.kbCollection : schema.kbArticle;
	const rows = await db
		.select({ id: table.id })
		.from(table)
		.where(and(eq(table.organizationId, orgId), eq(table.slug, slug)))
		.limit(2);
	return rows.some((r) => r.id !== exceptId);
}

function sameIdSet(a: string[], b: string[]): boolean {
	if (a.length !== b.length || new Set(b).size !== b.length) return false;
	const set = new Set(a);
	return b.every((id) => set.has(id));
}

/** An article with its collection, tags and draft. For admin use; never serve the draft publicly. */
export async function getKbArticle(orgId: string, articleId: string) {
	return (
		(await db.query.kbArticle.findFirst({
			where: and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.id, articleId)),
			with: { collection: true, draft: true, tags: { with: { tag: true } } },
		})) ?? null
	);
}

/**
 * A publicly visible article by slug, without its draft. Returns null for anything not public, so callers serving
 * the public page, search or the unauthenticated API cannot leak private or unpublished content.
 */
export async function getPublicKbArticleBySlug(orgId: string, slug: string) {
	const [row] = await db
		.select({ article: schema.kbArticle, collection: schema.kbCollection })
		.from(schema.kbArticle)
		.innerJoin(schema.kbCollection, eq(schema.kbCollection.id, schema.kbArticle.collectionId))
		.where(and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.slug, slug), kbArticlePublicWhere()))
		.limit(1);
	return row ? { ...row.article, collection: row.collection } : null;
}

/** A publicly visible article by id (same rules as `getPublicKbArticleBySlug`), or null. */
export async function getPublicKbArticleById(orgId: string, articleId: string) {
	const [row] = await db
		.select({ id: schema.kbArticle.id })
		.from(schema.kbArticle)
		.innerJoin(schema.kbCollection, eq(schema.kbCollection.id, schema.kbArticle.collectionId))
		.where(
			and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.id, articleId), kbArticlePublicWhere())
		)
		.limit(1);
	return row ?? null;
}

/**
 * Whether an organization serves its knowledge base publicly: the public page and the public knowledge base are both
 * on. The one definition for the public pages, the sitemap and the reader vote routes.
 */
export function isPublicKbEnabled(settings: schema.OrganizationSettings | null | undefined): boolean {
	return !!settings?.enablePublicPage && !!settings.publicKnowledgeBase;
}

/** Whether the organization has any publicly visible article; the public page hides the knowledge base otherwise. */
export async function hasPublicKbArticles(orgId: string): Promise<boolean> {
	const [row] = await db
		.select({ id: schema.kbArticle.id })
		.from(schema.kbArticle)
		.innerJoin(schema.kbCollection, eq(schema.kbCollection.id, schema.kbArticle.collectionId))
		.where(and(eq(schema.kbArticle.organizationId, orgId), kbArticlePublicWhere()))
		.limit(1);
	return !!row;
}

/** The public tags on the given articles, one row per article and tag. Private tags are never returned. */
export async function listPublicKbArticleTags(orgId: string, articleIds: string[]) {
	if (articleIds.length === 0) return [];
	return db
		.select({
			articleId: schema.kbArticleTag.articleId,
			id: schema.kbTag.id,
			name: schema.kbTag.name,
			color: schema.kbTag.color,
		})
		.from(schema.kbArticleTag)
		.innerJoin(schema.kbTag, eq(schema.kbTag.id, schema.kbArticleTag.tagId))
		.where(
			and(
				eq(schema.kbArticleTag.organizationId, orgId),
				inArray(schema.kbArticleTag.articleId, articleIds),
				eq(schema.kbTag.visible, "public")
			)
		)
		.orderBy(asc(schema.kbTag.name));
}

// ─── Public read API (SAY-129) ───────────────────────────────────────────────

/** Public articles that have a public tag `tagId`. */
function kbArticleHasPublicTag(tagId: string): SQL {
	return sql`exists (${db
		.select({ one: sql`1` })
		.from(schema.kbArticleTag)
		.innerJoin(schema.kbTag, eq(schema.kbTag.id, schema.kbArticleTag.tagId))
		.where(
			and(
				eq(schema.kbArticleTag.articleId, schema.kbArticle.id),
				eq(schema.kbArticleTag.tagId, tagId),
				eq(schema.kbTag.visible, "public")
			)
		)})`;
}

/**
 * One page of an organization's public articles, in the order the public knowledge base shows them (collection, then
 * article position), optionally in one collection and/or with one public tag. `total` counts every match.
 */
export async function listPublicKbArticlesPage(
	orgId: string,
	opts: { collectionId?: string; tagId?: string; page: number; limit: number }
) {
	const where = and(
		eq(schema.kbArticle.organizationId, orgId),
		kbArticlePublicWhere(),
		opts.collectionId ? eq(schema.kbArticle.collectionId, opts.collectionId) : undefined,
		opts.tagId ? kbArticleHasPublicTag(opts.tagId) : undefined
	);
	const [rows, [count]] = await Promise.all([
		db
			.select({
				id: schema.kbArticle.id,
				title: schema.kbArticle.title,
				slug: schema.kbArticle.slug,
				publishedContent: schema.kbArticle.publishedContent,
				publishedAt: schema.kbArticle.publishedAt,
				publishedVersion: schema.kbArticle.publishedVersion,
				collection: {
					id: schema.kbCollection.id,
					name: schema.kbCollection.name,
					slug: schema.kbCollection.slug,
				},
			})
			.from(schema.kbArticle)
			.innerJoin(schema.kbCollection, eq(schema.kbCollection.id, schema.kbArticle.collectionId))
			.where(where)
			.orderBy(asc(schema.kbCollection.position), asc(schema.kbArticle.position), asc(schema.kbArticle.createdAt))
			.limit(opts.limit)
			.offset((opts.page - 1) * opts.limit),
		db
			.select({ count: sql<number>`count(*)::int` })
			.from(schema.kbArticle)
			.innerJoin(schema.kbCollection, eq(schema.kbCollection.id, schema.kbArticle.collectionId))
			.where(where),
	]);
	return { rows, total: count?.count ?? 0 };
}

/**
 * Which articles readers can see right now (`kbArticlePublicWhere`), among those given by id, in a collection, or with
 * a tag (any of the three; none = the whole org). Lets writes tell the public channel only about changes readers can
 * see: call it before and after the change.
 */
export async function listLiveKbArticleIds(
	orgId: string,
	scope: { articleIds?: string[]; collectionId?: string; tagId?: string } = {}
): Promise<string[]> {
	if (scope.articleIds?.length === 0) return [];
	const rows = await db
		.select({ id: schema.kbArticle.id })
		.from(schema.kbArticle)
		.innerJoin(schema.kbCollection, eq(schema.kbCollection.id, schema.kbArticle.collectionId))
		.where(
			and(
				eq(schema.kbArticle.organizationId, orgId),
				kbArticlePublicWhere(),
				scope.articleIds ? inArray(schema.kbArticle.id, scope.articleIds) : undefined,
				scope.collectionId ? eq(schema.kbArticle.collectionId, scope.collectionId) : undefined,
				scope.tagId
					? inArray(
							schema.kbArticle.id,
							db
								.select({ id: schema.kbArticleTag.articleId })
								.from(schema.kbArticleTag)
								.where(eq(schema.kbArticleTag.tagId, scope.tagId))
						)
					: undefined
			)
		);
	return rows.map((row) => row.id);
}

/** Public collections that have at least one public article, in position order, with how many they have. */
export async function listPublicKbCollections(orgId: string) {
	return db
		.select({
			id: schema.kbCollection.id,
			name: schema.kbCollection.name,
			slug: schema.kbCollection.slug,
			description: schema.kbCollection.description,
			articleCount: sql<number>`count(${schema.kbArticle.id})::int`,
		})
		.from(schema.kbCollection)
		.innerJoin(schema.kbArticle, eq(schema.kbArticle.collectionId, schema.kbCollection.id))
		.where(and(eq(schema.kbCollection.organizationId, orgId), kbArticlePublicWhere()))
		.groupBy(schema.kbCollection.id)
		.orderBy(asc(schema.kbCollection.position), asc(schema.kbCollection.createdAt));
}

/** Public tags used by at least one public article, by name, with how many public articles have them. */
export async function listPublicKbTags(orgId: string) {
	return db
		.select({
			id: schema.kbTag.id,
			name: schema.kbTag.name,
			color: schema.kbTag.color,
			articleCount: sql<number>`count(${schema.kbArticle.id})::int`,
		})
		.from(schema.kbTag)
		.innerJoin(schema.kbArticleTag, eq(schema.kbArticleTag.tagId, schema.kbTag.id))
		.innerJoin(schema.kbArticle, eq(schema.kbArticle.id, schema.kbArticleTag.articleId))
		.innerJoin(schema.kbCollection, eq(schema.kbCollection.id, schema.kbArticle.collectionId))
		.where(and(eq(schema.kbTag.organizationId, orgId), eq(schema.kbTag.visible, "public"), kbArticlePublicWhere()))
		.groupBy(schema.kbTag.id)
		.orderBy(asc(schema.kbTag.name));
}

export async function createKbArticle(input: {
	/** Set when the caller needs the id up front (e.g. a blank article whose slug is its id). */
	id?: string;
	organizationId: string;
	collectionId: string;
	title: string;
	slug: string;
	visible?: schema.kbArticleType["visible"];
	position?: number;
	authorId: string | null;
	content?: NodeJSON | null;
}) {
	const { content, ...article } = input;
	return db.transaction(async (tx) => {
		await clearKbRedirect(tx, input.organizationId, "article", input.slug);
		const [row] = await tx.insert(schema.kbArticle).values(article).returning();
		if (!row) throw new Error("Failed to create knowledge base article");
		await tx.insert(schema.kbArticleDraft).values({
			articleId: row.id,
			organizationId: row.organizationId,
			content: content ?? null,
			updatedBy: input.authorId,
		});
		return row;
	});
}

type KbArticleMetaPatch = Partial<
	Pick<schema.kbArticleType, "title" | "slug" | "visible" | "collectionId" | "position">
>;

/**
 * Updates an article's metadata, recording each change to visibility, collection, title or slug in the change log.
 * A slug change leaves a redirect from the old slug.
 */
export async function updateKbArticle(
	orgId: string,
	articleId: string,
	patch: KbArticleMetaPatch,
	actorId: string | null
) {
	return db.transaction(async (tx) => {
		const current = await tx.query.kbArticle.findFirst({
			where: and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.id, articleId)),
		});
		if (!current) return null;

		if (patch.collectionId !== undefined && patch.collectionId !== current.collectionId) {
			const target = await tx.query.kbCollection.findFirst({
				where: and(eq(schema.kbCollection.organizationId, orgId), eq(schema.kbCollection.id, patch.collectionId)),
			});
			if (!target) throw new Error("Collection not found in this organization");
		}

		if (patch.slug !== undefined && patch.slug !== current.slug) {
			await clearKbRedirect(tx, orgId, "article", patch.slug);
			await tx
				.insert(schema.kbSlugRedirect)
				.values({ organizationId: orgId, kind: "article", fromSlug: current.slug, articleId })
				.onConflictDoUpdate({
					target: [
						schema.kbSlugRedirect.organizationId,
						schema.kbSlugRedirect.kind,
						schema.kbSlugRedirect.fromSlug,
					],
					set: { articleId, collectionId: null, createdAt: new Date() },
				});
		}

		const fields = [
			["visibility", "visible"],
			["collection", "collectionId"],
			["title", "title"],
			["slug", "slug"],
		] as const;
		const changes = fields
			.filter(([, key]) => patch[key] !== undefined && patch[key] !== current[key])
			.map(([field, key]) => ({
				organizationId: orgId,
				articleId,
				actorId,
				field,
				fromValue: current[key],
				toValue: patch[key],
			}));
		if (changes.length) await tx.insert(schema.kbArticleChange).values(changes);

		const [row] = await tx
			.update(schema.kbArticle)
			.set({ ...patch, updatedAt: new Date() })
			.where(eq(schema.kbArticle.id, articleId))
			.returning();
		return row ?? null;
	});
}

/** Every distinct image/video URL in an article's draft, published copy and versions (SAY-122 file cleanup). */
export async function listKbArticleMediaUrls(orgId: string, articleId: string): Promise<string[]> {
	const [article, draft, versions] = await Promise.all([
		db.query.kbArticle.findFirst({
			where: and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.id, articleId)),
			columns: { publishedContent: true },
		}),
		db.query.kbArticleDraft.findFirst({
			where: and(eq(schema.kbArticleDraft.organizationId, orgId), eq(schema.kbArticleDraft.articleId, articleId)),
			columns: { content: true },
		}),
		db.query.kbArticleVersion.findMany({
			where: and(
				eq(schema.kbArticleVersion.organizationId, orgId),
				eq(schema.kbArticleVersion.articleId, articleId)
			),
			columns: { content: true },
		}),
	]);
	const docs = [article?.publishedContent, draft?.content, ...versions.map((version) => version.content)];
	return [...new Set(docs.flatMap((doc) => extractMediaUrls(doc)))];
}

/**
 * Of `urls`, the ones no knowledge base content in the org uses any more: no article's draft, published copy or
 * version. Call after the change that dropped them (deleting an article, discarding a draft).
 */
export async function findUnusedKbMediaUrls(orgId: string, urls: string[]): Promise<string[]> {
	if (urls.length === 0) return [];
	const [articles, drafts, versions] = await Promise.all([
		db.query.kbArticle.findMany({
			where: and(eq(schema.kbArticle.organizationId, orgId), isNotNull(schema.kbArticle.publishedContent)),
			columns: { publishedContent: true },
		}),
		db.query.kbArticleDraft.findMany({
			where: eq(schema.kbArticleDraft.organizationId, orgId),
			columns: { content: true },
		}),
		db.query.kbArticleVersion.findMany({
			where: eq(schema.kbArticleVersion.organizationId, orgId),
			columns: { content: true },
		}),
	]);
	const used = new Set(
		[
			...articles.map((article) => article.publishedContent),
			...drafts.map((draft) => draft.content),
			...versions.map((version) => version.content),
		].flatMap((doc) => extractMediaUrls(doc))
	);
	return urls.filter((url) => !used.has(url));
}

export async function deleteKbArticle(orgId: string, articleId: string): Promise<boolean> {
	const deleted = await db
		.delete(schema.kbArticle)
		.where(and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.id, articleId)))
		.returning({ id: schema.kbArticle.id });
	return deleted.length > 0;
}

/**
 * Deletes an article its author created and then left without filling in: no title, never published, empty draft.
 * Returns false (and deletes nothing) if any of that isn't true, so it's safe to call on every exit.
 */
export async function discardBlankKbArticle(orgId: string, articleId: string, userId: string): Promise<boolean> {
	const deleted = await db
		.delete(schema.kbArticle)
		.where(
			and(
				eq(schema.kbArticle.organizationId, orgId),
				eq(schema.kbArticle.id, articleId),
				eq(schema.kbArticle.authorId, userId),
				eq(schema.kbArticle.title, ""),
				isNull(schema.kbArticle.publishedAt),
				notExists(
					db
						.select({ id: schema.kbArticleDraft.articleId })
						.from(schema.kbArticleDraft)
						.where(
							and(
								eq(schema.kbArticleDraft.articleId, schema.kbArticle.id),
								isNotNull(schema.kbArticleDraft.content)
							)
						)
				)
			)
		)
		.returning({ id: schema.kbArticle.id });
	return deleted.length > 0;
}

// ─── Search ──────────────────────────────────────────────────────────────────

/**
 * Who the search is for. `public`: one organization's public articles (published text only). `member`: every article
 * in the organizations the user belongs to (optionally one of them), drafts and private ones included.
 */
export type KbSearchScope = { scope: "public"; orgId: string } | { scope: "member"; userId: string; orgId?: string };

export type KbSearchOptions = KbSearchScope & { collectionId?: string; tagId?: string; limit?: number };

export interface KbSearchHit {
	id: string;
	organizationId: string;
	organizationName: string;
	organizationSlug: string;
	title: string;
	slug: string;
	visible: "public" | "private";
	publishedAt: Date | null;
	collection: { id: string; name: string; slug: string; visible: "public" | "private" };
	/** Plain text around the first match (or the start of the article), or null when it has no text. */
	snippet: string | null;
}

const KB_SEARCH_LIMIT = 50;

/**
 * How close a title must be to count as a typo match (pg_trgm `word_similarity`, 0 to 1). 0.45 lets "taged artcle"
 * find "Tagged article" while unrelated titles stay under 0.2. Compared directly rather than with `<%`, whose
 * threshold is a session setting fixed at 0.6.
 */
const KB_TITLE_SIMILARITY = 0.45;

/** The text of a ProseKit document column, for `ts_headline` (same `text` values the search vector uses). */
function kbDocumentText(content: SQL): SQL {
	return sql`array_to_string(array(select jsonb_array_elements_text(jsonb_path_query_array(${content}, 'strict $.**.text'))), ' ')`;
}

/**
 * Knowledge base search (SAY-127), shared by the public page, the admin and the API. Matches, best first:
 * - full-text on the title and body (`search_vector`, English stemming, every word a prefix so it works while typing);
 * - the title by similarity (pg_trgm), so small typos still find it (no index needed: only the caller's organizations are searched);
 * - a tag whose name contains the query.
 * Member searches also match the draft (pending title and unpublished text).
 */
export async function searchKbArticles(text: string, opts: KbSearchOptions): Promise<KbSearchHit[]> {
	const raw = normalizeKbSearchText(text);
	const tsquery = toKbTsQuery(raw);
	if (!tsquery) return [];
	const isMember = opts.scope === "member";
	const limit = Math.min(Math.max(opts.limit ?? 20, 1), KB_SEARCH_LIMIT);
	const a = schema.kbArticle;
	const d = schema.kbArticleDraft;
	const c = schema.kbCollection;
	const q = sql`to_tsquery('english', ${tsquery})`;
	const publicTagsOnly = isMember ? sql`` : sql` and ${schema.kbTag.visible} = 'public'`;

	const tagMatch = sql`exists (select 1 from ${schema.kbArticleTag} inner join ${schema.kbTag} on ${schema.kbTag.id} = ${schema.kbArticleTag.tagId} where ${schema.kbArticleTag.articleId} = ${a.id} and ${schema.kbTag.name} ilike ${kbContainsPattern(raw)}${publicTagsOnly})`;
	const textRank = isMember
		? sql`greatest(ts_rank_cd(${a.searchVector}, ${q}), coalesce(ts_rank_cd(${d.searchVector}, ${q}), 0))`
		: sql`ts_rank_cd(${a.searchVector}, ${q})`;
	const titleSimilarity = isMember
		? sql`greatest(word_similarity(${raw}, ${a.title}), coalesce(word_similarity(${raw}, ${d.title}), 0))`
		: sql`word_similarity(${raw}, ${a.title})`;
	const rank = sql<number>`${textRank} + ${titleSimilarity} + (case when ${tagMatch} then 0.2 else 0 end)`;

	const matches = or(
		sql`${a.searchVector} @@ ${q}`,
		sql`word_similarity(${raw}, ${a.title}) >= ${KB_TITLE_SIMILARITY}`,
		isMember ? sql`${d.searchVector} @@ ${q}` : undefined,
		isMember ? sql`word_similarity(${raw}, ${d.title}) >= ${KB_TITLE_SIMILARITY}` : undefined,
		tagMatch
	);
	const tagFilter = opts.tagId
		? sql`exists (select 1 from ${schema.kbArticleTag} inner join ${schema.kbTag} on ${schema.kbTag.id} = ${schema.kbArticleTag.tagId} where ${schema.kbArticleTag.articleId} = ${a.id} and ${schema.kbTag.id} = ${opts.tagId}${publicTagsOnly})`
		: undefined;
	const access = isMember
		? and(
				sql`exists (select 1 from ${schema.member} where ${schema.member.organizationId} = ${a.organizationId} and ${schema.member.userId} = ${opts.userId})`,
				opts.orgId ? eq(a.organizationId, opts.orgId) : undefined
			)
		: and(eq(a.organizationId, opts.orgId), kbArticlePublicWhere());

	const hits = await db
		.select({
			id: a.id,
			organizationId: a.organizationId,
			organizationName: schema.organization.name,
			organizationSlug: schema.organization.slug,
			title: a.title,
			slug: a.slug,
			visible: a.visible,
			publishedAt: a.publishedAt,
			collection: { id: c.id, name: c.name, slug: c.slug, visible: c.visible },
			rank,
		})
		.from(a)
		.innerJoin(c, eq(c.id, a.collectionId))
		.innerJoin(schema.organization, eq(schema.organization.id, a.organizationId))
		.leftJoin(d, eq(d.articleId, a.id))
		.where(and(access, matches, opts.collectionId ? eq(a.collectionId, opts.collectionId) : undefined, tagFilter))
		.orderBy(desc(rank), desc(a.publishedAt), asc(a.title))
		.limit(limit);
	if (!hits.length) return [];

	// Snippets only for the rows returned. Members see the draft text when there is one, since that's what they edit.
	const content = isMember ? sql`coalesce(${d.content}, ${a.publishedContent})` : sql`${a.publishedContent}`;
	const snippets = await db
		.select({
			id: a.id,
			snippet: sql<string>`ts_headline('english', ${kbDocumentText(content)}, ${q}, 'MaxFragments=1, MaxWords=24, MinWords=12, StartSel="", StopSel=""')`,
		})
		.from(a)
		.leftJoin(d, eq(d.articleId, a.id))
		.where(
			inArray(
				a.id,
				hits.map((hit) => hit.id)
			)
		);
	const snippetById = new Map(snippets.map((row) => [row.id, row.snippet.trim() || null]));
	return hits.map(({ rank: _rank, ...hit }) => ({ ...hit, snippet: snippetById.get(hit.id) ?? null }));
}

// ─── Drafts, publishing and versions ─────────────────────────────────────────

export type KbDraftSaveResult =
	| { ok: true; draft: schema.kbArticleDraftType }
	| { ok: false; reason: "conflict"; draft: schema.kbArticleDraftType }
	| { ok: false; reason: "not_found" };

/**
 * Saves the shared draft if nobody else has saved since `baseRevision`. On a conflict, returns the current draft so
 * the caller can merge or reload instead of overwriting.
 */
export async function saveKbArticleDraft(
	orgId: string,
	articleId: string,
	content: NodeJSON,
	baseRevision: number,
	userId: string | null
): Promise<KbDraftSaveResult> {
	const [saved] = await db
		.update(schema.kbArticleDraft)
		.set({ content, revision: sql`${schema.kbArticleDraft.revision} + 1`, updatedBy: userId, updatedAt: new Date() })
		.where(
			and(
				eq(schema.kbArticleDraft.organizationId, orgId),
				eq(schema.kbArticleDraft.articleId, articleId),
				eq(schema.kbArticleDraft.revision, baseRevision)
			)
		)
		.returning();
	if (saved) return { ok: true, draft: saved };

	const current = await db.query.kbArticleDraft.findFirst({
		where: and(eq(schema.kbArticleDraft.organizationId, orgId), eq(schema.kbArticleDraft.articleId, articleId)),
	});
	return current ? { ok: false, reason: "conflict", draft: current } : { ok: false, reason: "not_found" };
}

/**
 * Changes the title of a published article in its draft, so it only goes live on the next publish. Doesn't move the
 * draft's revision: the title saves on its own and mustn't make a content save in flight look like a conflict.
 */
export async function setKbArticleDraftTitle(orgId: string, articleId: string, title: string, userId: string | null) {
	return db.transaction(async (tx) => {
		const article = await tx.query.kbArticle.findFirst({
			where: and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.id, articleId)),
			columns: { title: true, publishedContent: true, publishedAt: true },
			with: { draft: { columns: { content: true } } },
		});
		if (!article?.draft) return null;
		const pending = title === article.title ? null : title;
		const [draft] = await tx
			.update(schema.kbArticleDraft)
			.set({
				title: pending,
				updatedBy: userId,
				updatedAt: draftUpdatedAt(article, { content: article.draft.content, title: pending }),
			})
			.where(eq(schema.kbArticleDraft.articleId, articleId))
			.returning();
		return draft ?? null;
	});
}

/**
 * When a draft that's just been written counts as changed: now, unless it's exactly what's live (same content, no
 * pending title), in which case the published time, since `hasUnpublishedChanges` compares the two times.
 */
function draftUpdatedAt(
	article: { publishedContent: NodeJSON | null; publishedAt: Date | null },
	draft: { content: NodeJSON | null; title: string | null }
): Date {
	const matchesLive =
		!!article.publishedAt &&
		draft.title === null &&
		JSON.stringify(draft.content) === JSON.stringify(article.publishedContent);
	return matchesLive && article.publishedAt ? article.publishedAt : new Date();
}

/** The shared draft plus what's needed to compare it with the live article. Admin only. */
export async function getKbArticleDraft(orgId: string, articleId: string) {
	const article = await db.query.kbArticle.findFirst({
		where: and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.id, articleId)),
		columns: { id: true, publishedContent: true, publishedAt: true, publishedVersion: true },
		with: { draft: true },
	});
	if (!article?.draft) return null;
	return {
		articleId: article.id,
		content: article.draft.content,
		/** A title change waiting to be published, or null. */
		title: article.draft.title,
		revision: article.draft.revision,
		updatedBy: article.draft.updatedBy,
		updatedAt: article.draft.updatedAt,
		publishedContent: article.publishedContent,
		publishedAt: article.publishedAt,
		publishedVersion: article.publishedVersion,
	};
}

export type KbArticleDraftView = NonNullable<Awaited<ReturnType<typeof getKbArticleDraft>>>;

/**
 * Throws away unpublished edits: the draft goes back to the published content. Returns null when the article has
 * never been published (there's nothing to go back to).
 */
export async function discardKbArticleDraft(orgId: string, articleId: string, userId: string | null) {
	return db.transaction(async (tx) => {
		const article = await tx.query.kbArticle.findFirst({
			where: and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.id, articleId)),
			columns: { publishedContent: true, publishedAt: true },
		});
		if (!article?.publishedContent || !article.publishedAt) return null;
		const [draft] = await tx
			.update(schema.kbArticleDraft)
			.set({
				content: article.publishedContent,
				title: null,
				revision: sql`${schema.kbArticleDraft.revision} + 1`,
				updatedBy: userId,
				// The published time, not now: the draft is that version again, and `hasUnpublishedChanges`
				// compares the two times.
				updatedAt: article.publishedAt,
			})
			.where(eq(schema.kbArticleDraft.articleId, articleId))
			.returning();
		return draft ?? null;
	});
}

/**
 * Publishes the current draft: copies it to the article and records a new version. `expectedRevision` is the draft
 * revision the publisher was looking at; if the draft has been saved since, nothing is published (`conflict`).
 */
export async function publishKbArticle(
	orgId: string,
	articleId: string,
	userId: string | null,
	expectedRevision: number
): Promise<{ ok: true; article: schema.kbArticleType } | { ok: false; reason: "not_found" | "empty" | "conflict" }> {
	return db.transaction(async (tx) => {
		const [article] = await tx
			.select()
			.from(schema.kbArticle)
			.where(and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.id, articleId)))
			.for("update");
		if (!article) return { ok: false, reason: "not_found" };

		const draft = await tx.query.kbArticleDraft.findFirst({ where: eq(schema.kbArticleDraft.articleId, articleId) });
		if (!draft?.content) return { ok: false, reason: "empty" };
		if (draft.revision !== expectedRevision) return { ok: false, reason: "conflict" };

		const now = new Date();
		const version = article.publishedVersion + 1;
		const title = draft.title ?? article.title;
		await tx.insert(schema.kbArticleVersion).values({
			organizationId: orgId,
			articleId,
			version,
			title,
			content: draft.content,
			publishedBy: userId,
			publishedAt: now,
		});
		if (title !== article.title) {
			await tx.insert(schema.kbArticleChange).values({
				organizationId: orgId,
				articleId,
				actorId: userId,
				field: "title",
				fromValue: article.title,
				toValue: title,
			});
		}
		await tx.update(schema.kbArticleDraft).set({ title: null }).where(eq(schema.kbArticleDraft.articleId, articleId));
		const [row] = await tx
			.update(schema.kbArticle)
			.set({
				title,
				publishedContent: draft.content,
				publishedAt: now,
				publishedBy: userId,
				publishedVersion: version,
				updatedAt: now,
			})
			.where(eq(schema.kbArticle.id, articleId))
			.returning();
		return row ? { ok: true, article: row } : { ok: false, reason: "not_found" };
	});
}

/**
 * Takes an article off the public page. Its draft and version history are kept. A title waiting in the draft becomes
 * the article's title, since with nothing live the title is edited directly again.
 */
export async function unpublishKbArticle(orgId: string, articleId: string) {
	return db.transaction(async (tx) => {
		const draft = await tx.query.kbArticleDraft.findFirst({
			where: and(eq(schema.kbArticleDraft.organizationId, orgId), eq(schema.kbArticleDraft.articleId, articleId)),
			columns: { title: true },
		});
		if (draft?.title) {
			await tx
				.update(schema.kbArticleDraft)
				.set({ title: null })
				.where(eq(schema.kbArticleDraft.articleId, articleId));
		}
		const [row] = await tx
			.update(schema.kbArticle)
			.set({
				...(draft?.title ? { title: draft.title } : {}),
				publishedContent: null,
				publishedAt: null,
				publishedBy: null,
				updatedAt: new Date(),
			})
			.where(and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.id, articleId)))
			.returning();
		return row ?? null;
	});
}

/** Published versions, newest first, without their content (see `getKbArticleVersion`). */
export async function listKbArticleVersions(orgId: string, articleId: string) {
	return db.query.kbArticleVersion.findMany({
		where: and(eq(schema.kbArticleVersion.organizationId, orgId), eq(schema.kbArticleVersion.articleId, articleId)),
		columns: { content: false },
		orderBy: desc(schema.kbArticleVersion.version),
	});
}

/** One published version, with its content. */
export async function getKbArticleVersion(orgId: string, articleId: string, version: number) {
	const row = await db.query.kbArticleVersion.findFirst({
		where: and(
			eq(schema.kbArticleVersion.organizationId, orgId),
			eq(schema.kbArticleVersion.articleId, articleId),
			eq(schema.kbArticleVersion.version, version)
		),
	});
	return row ?? null;
}

/**
 * Copies a published version's content and title into the draft. Nothing goes live until the draft is published
 * again. Restoring the version that's live leaves the draft counting as unchanged.
 */
export async function restoreKbArticleVersion(
	orgId: string,
	articleId: string,
	version: number,
	userId: string | null
) {
	return db.transaction(async (tx) => {
		const snapshot = await tx.query.kbArticleVersion.findFirst({
			where: and(
				eq(schema.kbArticleVersion.organizationId, orgId),
				eq(schema.kbArticleVersion.articleId, articleId),
				eq(schema.kbArticleVersion.version, version)
			),
		});
		if (!snapshot) return null;
		const article = await tx.query.kbArticle.findFirst({
			where: eq(schema.kbArticle.id, articleId),
			columns: { title: true, publishedContent: true, publishedAt: true },
		});
		if (!article) return null;
		const title = snapshot.title === article.title ? null : snapshot.title;
		const [draft] = await tx
			.update(schema.kbArticleDraft)
			.set({
				content: snapshot.content,
				title,
				revision: sql`${schema.kbArticleDraft.revision} + 1`,
				updatedBy: userId,
				updatedAt: draftUpdatedAt(article, { content: snapshot.content, title }),
			})
			.where(eq(schema.kbArticleDraft.articleId, articleId))
			.returning();
		return draft ?? null;
	});
}

export async function listKbArticleChanges(orgId: string, articleId: string) {
	return db.query.kbArticleChange.findMany({
		where: and(eq(schema.kbArticleChange.organizationId, orgId), eq(schema.kbArticleChange.articleId, articleId)),
		orderBy: desc(schema.kbArticleChange.createdAt),
	});
}

// ─── Tags ────────────────────────────────────────────────────────────────────

export async function listKbTags(orgId: string) {
	return db.query.kbTag.findMany({
		where: eq(schema.kbTag.organizationId, orgId),
		orderBy: asc(schema.kbTag.name),
	});
}

type KbTagInput = Pick<schema.kbTagType, "name" | "color" | "visible">;

/** Whether another tag in the org already has this name (names are unique per org). */
export async function isKbTagNameTaken(orgId: string, name: string, exceptId?: string) {
	const rows = await db.query.kbTag.findMany({
		columns: { id: true },
		where: and(eq(schema.kbTag.organizationId, orgId), eq(schema.kbTag.name, name)),
	});
	return rows.some((row) => row.id !== exceptId);
}

export async function createKbTag(orgId: string, input: KbTagInput) {
	const [row] = await db
		.insert(schema.kbTag)
		.values({ organizationId: orgId, ...input })
		.returning();
	return row ?? null;
}

export async function updateKbTag(orgId: string, tagId: string, patch: Partial<KbTagInput>) {
	const [row] = await db
		.update(schema.kbTag)
		.set(patch)
		.where(and(eq(schema.kbTag.organizationId, orgId), eq(schema.kbTag.id, tagId)))
		.returning();
	return row ?? null;
}

/**
 * Deletes a tag. It comes off every article (the join rows cascade); article content and drafts are untouched.
 * Returns the ids of the articles that had it, so callers can refresh them.
 */
export async function deleteKbTag(orgId: string, tagId: string) {
	return db.transaction(async (tx) => {
		const tagged = await tx.query.kbArticleTag.findMany({
			columns: { articleId: true },
			where: and(eq(schema.kbArticleTag.organizationId, orgId), eq(schema.kbArticleTag.tagId, tagId)),
		});
		const deleted = await tx
			.delete(schema.kbTag)
			.where(and(eq(schema.kbTag.organizationId, orgId), eq(schema.kbTag.id, tagId)))
			.returning({ id: schema.kbTag.id });
		return deleted.length ? { articleIds: tagged.map((t) => t.articleId) } : null;
	});
}

/** Ids of the articles that have this tag. */
export async function listKbTagArticleIds(orgId: string, tagId: string) {
	const rows = await db.query.kbArticleTag.findMany({
		columns: { articleId: true },
		where: and(eq(schema.kbArticleTag.organizationId, orgId), eq(schema.kbArticleTag.tagId, tagId)),
	});
	return rows.map((row) => row.articleId);
}

/** Replaces an article's tags, logging the change. Tags from other organizations are rejected. */
export async function setKbArticleTags(orgId: string, articleId: string, tagIds: string[], actorId: string | null) {
	return db.transaction(async (tx) => {
		const wanted = [...new Set(tagIds)];
		if (wanted.length) {
			const valid = await tx.query.kbTag.findMany({
				columns: { id: true },
				where: and(eq(schema.kbTag.organizationId, orgId), inArray(schema.kbTag.id, wanted)),
			});
			if (valid.length !== wanted.length) throw new Error("Tag not found in this organization");
		}

		const existing = await tx.query.kbArticleTag.findMany({
			columns: { tagId: true },
			where: and(eq(schema.kbArticleTag.organizationId, orgId), eq(schema.kbArticleTag.articleId, articleId)),
		});
		const before = existing.map((t) => t.tagId).sort();
		const after = [...wanted].sort();
		if (before.join() === after.join()) return after;

		await tx.delete(schema.kbArticleTag).where(eq(schema.kbArticleTag.articleId, articleId));
		if (after.length) {
			await tx
				.insert(schema.kbArticleTag)
				.values(after.map((tagId) => ({ organizationId: orgId, articleId, tagId })));
		}
		await tx
			.insert(schema.kbArticleChange)
			.values({ organizationId: orgId, articleId, actorId, field: "tags", fromValue: before, toValue: after });
		return after;
	});
}

// ─── Slug redirects ──────────────────────────────────────────────────────────

/** A slug that is now live can't also redirect elsewhere. */
async function clearKbRedirect(tx: Executor, orgId: string, kind: "collection" | "article", slug: string) {
	await tx
		.delete(schema.kbSlugRedirect)
		.where(
			and(
				eq(schema.kbSlugRedirect.organizationId, orgId),
				eq(schema.kbSlugRedirect.kind, kind),
				eq(schema.kbSlugRedirect.fromSlug, slug)
			)
		);
}

/** The current slug an old slug redirects to, or null. */
export async function resolveKbSlugRedirect(orgId: string, kind: "collection" | "article", fromSlug: string) {
	const [row] = await db
		.select({ collectionSlug: schema.kbCollection.slug, articleSlug: schema.kbArticle.slug })
		.from(schema.kbSlugRedirect)
		.leftJoin(schema.kbCollection, eq(schema.kbCollection.id, schema.kbSlugRedirect.collectionId))
		.leftJoin(schema.kbArticle, eq(schema.kbArticle.id, schema.kbSlugRedirect.articleId))
		.where(
			and(
				eq(schema.kbSlugRedirect.organizationId, orgId),
				eq(schema.kbSlugRedirect.kind, kind),
				eq(schema.kbSlugRedirect.fromSlug, fromSlug)
			)
		)
		.limit(1);
	if (!row) return null;
	return kind === "collection" ? row.collectionSlug : row.articleSlug;
}

/**
 * The article an old article slug redirects to, for warning an editor before they take that slug (SAY-125).
 * Members only: it names the article whatever its visibility.
 */
export async function getKbArticleSlugRedirectTarget(orgId: string, fromSlug: string) {
	const [row] = await db
		.select({ id: schema.kbArticle.id, title: schema.kbArticle.title })
		.from(schema.kbSlugRedirect)
		.innerJoin(schema.kbArticle, eq(schema.kbArticle.id, schema.kbSlugRedirect.articleId))
		.where(
			and(
				eq(schema.kbSlugRedirect.organizationId, orgId),
				eq(schema.kbSlugRedirect.kind, "article"),
				eq(schema.kbSlugRedirect.fromSlug, fromSlug)
			)
		)
		.limit(1);
	return row ?? null;
}

// ─── Votes and feedback ──────────────────────────────────────────────────────

/**
 * Records a reader's vote and optional message, replacing their earlier one. Identify the reader by `userId` when
 * signed in, otherwise by `anonHash` (same scheme as task votes).
 */
export async function upsertKbArticleFeedback(input: {
	organizationId: string;
	articleId: string;
	direction: schema.kbArticleFeedbackType["direction"];
	message?: string | null;
	userId?: string | null;
	anonHash?: string | null;
}) {
	const { userId = null, anonHash = null } = input;
	if (!userId && !anonHash) throw new Error("Feedback needs a userId or anonHash");

	const now = new Date();
	const values = {
		organizationId: input.organizationId,
		articleId: input.articleId,
		direction: input.direction,
		message: input.message?.trim() || null,
		userId,
		anonHash: userId ? null : anonHash,
		createdAt: now,
		updatedAt: now,
	};
	const [row] = await db
		.insert(schema.kbArticleFeedback)
		.values(values)
		.onConflictDoUpdate({
			target: userId
				? [schema.kbArticleFeedback.articleId, schema.kbArticleFeedback.userId]
				: [schema.kbArticleFeedback.articleId, schema.kbArticleFeedback.anonHash],
			set: { direction: values.direction, message: values.message, updatedAt: now },
		})
		.returning();
	return row;
}

/** How a reader is identified: their user id when signed in, otherwise the anonymous hash (as for task votes). */
export interface KbFeedbackReader {
	userId: string | null;
	anonHash: string | null;
}

function readerWhere(articleId: string, reader: KbFeedbackReader) {
	return and(
		eq(schema.kbArticleFeedback.articleId, articleId),
		reader.userId
			? eq(schema.kbArticleFeedback.userId, reader.userId)
			: eq(schema.kbArticleFeedback.anonHash, reader.anonHash ?? "")
	);
}

/** The reader's own vote and message on an article, or null. */
export async function getKbArticleFeedbackByReader(articleId: string, reader: KbFeedbackReader) {
	if (!reader.userId && !reader.anonHash) return null;
	const row = await db.query.kbArticleFeedback.findFirst({
		where: readerWhere(articleId, reader),
		columns: { direction: true, message: true },
	});
	return row ?? null;
}

/** Removes the reader's own vote and message. Returns whether there was one. */
export async function deleteKbArticleFeedbackByReader(articleId: string, reader: KbFeedbackReader) {
	if (!reader.userId && !reader.anonHash) return false;
	const rows = await db
		.delete(schema.kbArticleFeedback)
		.where(readerWhere(articleId, reader))
		.returning({ id: schema.kbArticleFeedback.id });
	return rows.length > 0;
}

/** Members only: never expose feedback publicly. Never returns the anonymous hash. */
export async function listKbArticleFeedback(orgId: string, articleId: string) {
	return db.query.kbArticleFeedback.findMany({
		where: and(eq(schema.kbArticleFeedback.organizationId, orgId), eq(schema.kbArticleFeedback.articleId, articleId)),
		columns: { anonHash: false },
		with: { user: { columns: { id: true, name: true, displayName: true, image: true } } },
		orderBy: desc(schema.kbArticleFeedback.createdAt),
	});
}

export type KbArticleFeedbackItem = Awaited<ReturnType<typeof listKbArticleFeedback>>[number];

/** Removes one vote and its message (moderation). Returns the article it was on, or null if it wasn't found. */
export async function deleteKbArticleFeedback(orgId: string, feedbackId: string) {
	const [row] = await db
		.delete(schema.kbArticleFeedback)
		.where(and(eq(schema.kbArticleFeedback.organizationId, orgId), eq(schema.kbArticleFeedback.id, feedbackId)))
		.returning({ articleId: schema.kbArticleFeedback.articleId });
	return row?.articleId ?? null;
}

export async function getKbArticleVoteCounts(articleId: string) {
	const [row] = await db
		.select({
			up: sql<number>`count(*) filter (where ${schema.kbArticleFeedback.direction} = 'up')::int`,
			down: sql<number>`count(*) filter (where ${schema.kbArticleFeedback.direction} = 'down')::int`,
		})
		.from(schema.kbArticleFeedback)
		.where(eq(schema.kbArticleFeedback.articleId, articleId));
	return { up: row?.up ?? 0, down: row?.down ?? 0 };
}

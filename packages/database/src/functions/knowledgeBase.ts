import { and, asc, desc, eq, inArray, isNotNull, type SQL, sql } from "drizzle-orm";
import type { NodeJSON } from "../../schema";
import { db, schema } from "..";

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

export async function createKbArticle(input: {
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

export async function deleteKbArticle(orgId: string, articleId: string): Promise<boolean> {
	const deleted = await db
		.delete(schema.kbArticle)
		.where(and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.id, articleId)))
		.returning({ id: schema.kbArticle.id });
	return deleted.length > 0;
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

/** Publishes the current draft: copies it to the article and records a new version. */
export async function publishKbArticle(orgId: string, articleId: string, userId: string | null) {
	return db.transaction(async (tx) => {
		const [article] = await tx
			.select()
			.from(schema.kbArticle)
			.where(and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.id, articleId)))
			.for("update");
		if (!article) return null;

		const draft = await tx.query.kbArticleDraft.findFirst({ where: eq(schema.kbArticleDraft.articleId, articleId) });
		if (!draft?.content) throw new Error("Cannot publish an empty draft");

		const now = new Date();
		const version = article.publishedVersion + 1;
		await tx.insert(schema.kbArticleVersion).values({
			organizationId: orgId,
			articleId,
			version,
			title: article.title,
			content: draft.content,
			publishedBy: userId,
			publishedAt: now,
		});
		const [row] = await tx
			.update(schema.kbArticle)
			.set({
				publishedContent: draft.content,
				publishedAt: now,
				publishedBy: userId,
				publishedVersion: version,
				updatedAt: now,
			})
			.where(eq(schema.kbArticle.id, articleId))
			.returning();
		return row ?? null;
	});
}

/** Takes an article off the public page. Its draft and version history are kept. */
export async function unpublishKbArticle(orgId: string, articleId: string) {
	const [row] = await db
		.update(schema.kbArticle)
		.set({ publishedContent: null, publishedAt: null, publishedBy: null, updatedAt: new Date() })
		.where(and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.id, articleId)))
		.returning();
	return row ?? null;
}

export async function listKbArticleVersions(orgId: string, articleId: string) {
	return db.query.kbArticleVersion.findMany({
		where: and(eq(schema.kbArticleVersion.organizationId, orgId), eq(schema.kbArticleVersion.articleId, articleId)),
		orderBy: desc(schema.kbArticleVersion.version),
	});
}

/** Copies a published version's content into the draft. Nothing goes live until the draft is published again. */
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
		const [draft] = await tx
			.update(schema.kbArticleDraft)
			.set({
				content: snapshot.content,
				revision: sql`${schema.kbArticleDraft.revision} + 1`,
				updatedBy: userId,
				updatedAt: new Date(),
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

/** Members only: never expose feedback publicly. */
export async function listKbArticleFeedback(orgId: string, articleId: string) {
	return db.query.kbArticleFeedback.findMany({
		where: and(eq(schema.kbArticleFeedback.organizationId, orgId), eq(schema.kbArticleFeedback.articleId, articleId)),
		orderBy: desc(schema.kbArticleFeedback.createdAt),
	});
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

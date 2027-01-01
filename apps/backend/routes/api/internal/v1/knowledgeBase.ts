import { randomUUID } from "node:crypto";
import {
	createKbArticle,
	createKbCollection,
	createKbTag,
	db,
	deleteKbArticle,
	deleteKbArticleFeedback,
	deleteKbArticleFeedbackByReader,
	deleteKbCollection,
	deleteKbTag,
	discardBlankKbArticle,
	discardKbArticleDraft,
	findUnusedKbMediaUrls,
	getBlockedUserIds,
	getKbAdminArticle,
	getKbAdminArticles,
	getKbArticleDraft,
	getKbArticleFeedbackByReader,
	getKbArticleSlugRedirectTarget,
	getKbArticleVersion,
	getKbCollection,
	getKbUsage,
	getPublicKbArticleById,
	isKbSlugTaken,
	isKbTagNameTaken,
	isOrganizationMember,
	isPublicKbEnabled,
	type KbFeedbackReader,
	listKbArticleChanges,
	listKbArticleFeedback,
	listKbArticleMediaUrls,
	listKbArticlesForAdmin,
	listKbArticleVersions,
	listKbCollections,
	listKbTagArticleIds,
	listKbTags,
	listLiveKbArticleIds,
	nextKbPosition,
	publishKbArticle,
	reorderKbArticles,
	reorderKbCollections,
	restoreKbArticleVersion,
	saveKbArticleDraft,
	schema,
	searchKbArticles,
	setKbArticleDraftTitle,
	setKbArticleTags,
	unpublishKbArticle,
	updateKbArticle,
	updateKbCollection,
	updateKbTag,
	upsertKbArticleFeedback,
} from "@repo/database";
import { checkKnowledgeBaseWrite, type KbWriteAction } from "@repo/edition";
import { generateSlug, KB_FEEDBACK_MAX_LENGTH } from "@repo/util";
import { and, eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import type { AppEnv } from "@/index";
import { findClientBysseId, setClientViewing, sseBroadcastPublic, sseBroadcastToRoom } from "@/routes/events";
import type { ServerEventBaseMessage } from "@/routes/events/types";
import { getAnonHash, getClientIP, traceOrgPermissionCheck } from "@/util";
import { canDeleteStoredFile, parseStoredFileUrl, removeStoredFile } from "../../../../lib/files";
import { checkFixedWindowRateLimit } from "../../../../lib/rateLimit";

/*
 * Knowledge base admin routes (SAY-120): collections and article metadata. Drafts, publishing and versions come
 * with SAY-122..124.
 *
 * Every write checks the member's team permission, then the plan (`checkKnowledgeBaseWrite`, SAY-119).
 * Changes are broadcast to the org's `knowledgeBase` room only: members can see private and unpublished content,
 * so nothing here goes to the public channel.
 *
 * Permissions:
 *  - collections (create, edit, reorder, delete, move their articles): knowledgeBase.manageCollections
 *  - articles (create, rename, move, reorder): knowledgeBase.editDrafts. Renaming a published article changes its
 *    draft; the new title goes live with the next publish.
 *  - article visibility, and a published article's slug or collection: knowledgeBase.publishDrafts as well, since
 *    they change what's public
 *  - deleting an article: knowledgeBase.manageCollections
 *  - tags (create, edit, delete): knowledgeBase.manageTags; setting an article's tags: knowledgeBase.editDrafts
 *  - drafts (read: any member; save, discard: knowledgeBase.editDrafts); presence: any member (their SSE connection)
 *  - publish, unpublish: knowledgeBase.publishDrafts; restoring a version into the draft: knowledgeBase.editDrafts
 *  - history and feedback (read: any member); removing feedback: moderation.manageVotes
 *  - reader votes (`/public/...`): anyone, signed in or not, on public articles of orgs with a public knowledge base;
 *    blocked users refused; rate limited per reader
 */

export const apiRouteAdminKnowledgeBase = new Hono<AppEnv>();

const KB_ROOM = "knowledgeBase";
type Visibility = "public" | "private";

function isVisibility(value: unknown): value is Visibility {
	return value === "public" || value === "private";
}

function broadcast(
	orgId: string,
	sseClientId: string | undefined,
	type: ServerEventBaseMessage["type"],
	data: unknown
) {
	const found = sseClientId ? findClientBysseId(sseClientId) : undefined;
	sseBroadcastToRoom(orgId, KB_ROOM, { type, data }, found?.id);
}

/**
 * Removes uploaded files that were in `urls` and that no knowledge base content in the org uses any more (SAY-122).
 * Call after the change that dropped them. Each file goes through the same rules as `DELETE /file`
 * (`canDeleteStoredFile`): your own uploads, or anyone's in the org if you're an admin; others are left. Best effort:
 * a failure is recorded and never fails the request.
 */
async function removeUnusedKbFiles(c: Context<AppEnv>, orgId: string, userId: string, urls: string[]) {
	const recordWideError = c.get("recordWideError");
	try {
		const unused = await findUnusedKbMediaUrls(orgId, urls);
		await Promise.all(
			unused.map(async (url) => {
				const file = parseStoredFileUrl(url);
				if (!file) return;
				const access = await canDeleteStoredFile(userId, file);
				// An org-private file must belong to this org, not just one the user can also delete from.
				if (!access.allowed || (file.privateId && access.orgId !== orgId)) return;
				await removeStoredFile(file, userId);
			})
		);
	} catch (err) {
		await recordWideError({
			name: "kb.files.cleanup.failed",
			error: err,
			code: "KB_FILE_CLEANUP_FAILED",
			message: "Failed to remove unused knowledge base files",
			contextData: { orgId, count: urls.length },
		});
	}
}

// ─── Public channel (SAY-123, SAY-129) ───────────────────────────────────────
// Readers (public pages, SDK sites) only hear about changes they can see: each write checks which affected articles
// are live (`listLiveKbArticleIds`) before and after, and broadcasts only if any were or are. Events carry ids only;
// readers refetch through the public API, which applies its own visibility rules.

/** Whether readers can see the article: published, public, in a public collection. */
async function isLiveKbArticle(orgId: string, articleId: string) {
	return (await listLiveKbArticleIds(orgId, { articleIds: [articleId] })).length > 0;
}

/**
 * Whether the organization serves its knowledge base publicly (`isPublicKbEnabled`). The public room is open whenever
 * the public page is on, so the knowledge base events check this too.
 */
async function orgServesPublicKb(orgId: string) {
	const org = await db.query.organization.findFirst({
		where: eq(schema.organization.id, orgId),
		columns: { settings: true },
	});
	return isPublicKbEnabled(org?.settings);
}

/** An article readers can see (or could, before this change) was published, edited, hidden, retagged or deleted. */
async function broadcastPublicArticle(orgId: string, articleId: string) {
	if (!(await orgServesPublicKb(orgId))) return;
	sseBroadcastPublic(orgId, { type: "UPDATE_KB_PUBLIC_ARTICLE", data: { articleId } });
}

/** The public lists changed: a public collection or tag, or the order of public articles or collections. */
async function broadcastPublicIndex(orgId: string) {
	if (!(await orgServesPublicKb(orgId))) return;
	sseBroadcastPublic(orgId, { type: "UPDATE_KB_PUBLIC_INDEX", data: {} });
}

async function broadcastCollections(orgId: string, sseClientId?: string) {
	broadcast(orgId, sseClientId, "UPDATE_KB_COLLECTIONS", await listKbCollections(orgId));
}

async function broadcastArticles(orgId: string, articleIds: string[], sseClientId?: string) {
	const articles = await getKbAdminArticles(orgId, articleIds);
	if (articles.length) broadcast(orgId, sseClientId, "UPDATE_KB_ARTICLES", articles);
}

/** Tells other editors the shared draft changed (saved, discarded, restored, or its title changed). */
function broadcastDraft(
	orgId: string,
	sseClientId: string | undefined,
	articleId: string,
	draft: schema.kbArticleDraftType
) {
	broadcast(orgId, sseClientId, "UPDATE_KB_DRAFT", {
		articleId,
		content: draft.content,
		title: draft.title,
		revision: draft.revision,
		updatedBy: draft.updatedBy,
		updatedAt: draft.updatedAt,
	});
}

async function broadcastTags(orgId: string, sseClientId?: string) {
	const tags = await listKbTags(orgId);
	broadcast(orgId, sseClientId, "UPDATE_KB_TAGS", tags);
	return tags;
}

/** The plan check for a write. Returns an error response, or null when allowed. */
async function planCheck(orgId: string, action: KbWriteAction) {
	const org = await db.query.organization.findFirst({
		where: eq(schema.organization.id, orgId),
		columns: { plan: true },
	});
	const result = checkKnowledgeBaseWrite(org?.plan, await getKbUsage(orgId), action);
	return result.allowed ? null : { error: result.message, reason: result.reason };
}

/** Looks up an article and runs the plan check for editing it. Returns an error reply, or null when allowed. */
async function articlePlanCheck(orgId: string, articleId: string) {
	const current = await db.query.kbArticle.findFirst({
		where: and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.id, articleId)),
		columns: { visible: true },
		with: { collection: { columns: { visible: true } } },
	});
	if (!current) return { status: 404 as const, body: { error: "Article not found" } };
	const blocked = await planCheck(orgId, {
		type: "editArticle",
		visibility: current.visible,
		collectionVisibility: current.collection.visible,
	});
	return blocked ? { status: 403 as const, body: blocked } : null;
}

/** A slug that's free in the organization: the requested one, or the base with -2, -3… appended. */
async function freeSlug(orgId: string, kind: "collection" | "article", wanted: string, exceptId?: string) {
	const base = generateSlug(wanted) || kind;
	let slug = base;
	for (let n = 2; await isKbSlugTaken(orgId, kind, slug, exceptId); n++) slug = `${base}-${n}`;
	return slug;
}

const denied = (what: string) => ({ success: false, error: `You don't have permission to ${what}.` }) as const;

// ─── Read ────────────────────────────────────────────────────────────────────

/** Everything the admin knowledge base page needs: collections, articles (no content) and tags. */
apiRouteAdminKnowledgeBase.get("/", async (c) => {
	const session = c.get("session");
	const orgId = c.req.query("org_id") ?? "";
	if (!orgId || !(await isOrganizationMember(orgId, session?.userId ?? ""))) {
		return c.json(denied("view this knowledge base"), 401);
	}
	const [collections, articles, tags] = await Promise.all([
		listKbCollections(orgId),
		listKbArticlesForAdmin(orgId),
		listKbTags(orgId),
	]);
	return c.json({ success: true, data: { collections, articles, tags } });
});

/**
 * Searches the articles of every organization the user belongs to (drafts and private ones included), or just
 * `org_id`'s. Used by the admin command palette and knowledge base page; see `searchKbArticles`.
 */
apiRouteAdminKnowledgeBase.get("/search", async (c) => {
	const session = c.get("session");
	if (!session?.userId) return c.json({ success: false, error: "UNAUTHORIZED" }, 401);
	const query = c.req.query("q") ?? "";
	if (query.trim().length < 2) return c.json({ success: true, data: [] });
	const limit = Number.parseInt(c.req.query("limit") ?? "", 10) || 10;
	const results = await searchKbArticles(query, {
		scope: "member",
		userId: session.userId,
		orgId: c.req.query("org_id") || undefined,
		collectionId: c.req.query("collection_id") || undefined,
		tagId: c.req.query("tag_id") || undefined,
		limit,
	});
	return c.json({ success: true, data: results });
});

// ─── Collections ─────────────────────────────────────────────────────────────

apiRouteAdminKnowledgeBase.post("/collection/create", async (c) => {
	const recordWideError = c.get("recordWideError");
	const session = c.get("session");
	const { org_id: orgId, sseClientId, name, description, visible } = await c.req.json();

	if (!(await traceOrgPermissionCheck(session?.userId || "", orgId, "knowledgeBase.manageCollections"))) {
		return c.json(denied("create collections"), 401);
	}
	const title = typeof name === "string" ? name.trim() : "";
	if (!title || title.length > 200) {
		return c.json({ success: false, error: "A collection needs a name of up to 200 characters." }, 400);
	}
	const visibility: Visibility = isVisibility(visible) ? visible : "private";

	const blocked = await planCheck(orgId, { type: "createCollection", visibility });
	if (blocked) return c.json({ success: false, ...blocked }, 403);

	try {
		const collection = await createKbCollection({
			organizationId: orgId,
			name: title,
			slug: await freeSlug(orgId, "collection", title),
			description: typeof description === "string" ? description.trim() || null : null,
			visible: visibility,
			position: await nextKbPosition(orgId),
			createdBy: session?.userId ?? null,
		});
		await broadcastCollections(orgId, sseClientId);
		return c.json({ success: true, data: collection });
	} catch (err) {
		await recordWideError({
			name: "kb.collection.create.failed",
			error: err,
			code: "KB_COLLECTION_CREATE_FAILED",
			message: "Failed to create knowledge base collection",
			contextData: { orgId },
		});
		return c.json({ success: false, error: "Failed to create collection" }, 500);
	}
});

apiRouteAdminKnowledgeBase.patch("/collection/update", async (c) => {
	const recordWideError = c.get("recordWideError");
	const session = c.get("session");
	const {
		org_id: orgId,
		sseClientId,
		collection_id: collectionId,
		name,
		slug,
		description,
		visible,
	} = await c.req.json();

	if (!(await traceOrgPermissionCheck(session?.userId || "", orgId, "knowledgeBase.manageCollections"))) {
		return c.json(denied("edit collections"), 401);
	}
	const current = await getKbCollection(orgId, collectionId);
	if (!current) return c.json({ success: false, error: "Collection not found" }, 404);

	const patch: Parameters<typeof updateKbCollection>[2] = {};
	if (name !== undefined) {
		const title = typeof name === "string" ? name.trim() : "";
		if (!title || title.length > 200) {
			return c.json({ success: false, error: "A collection needs a name of up to 200 characters." }, 400);
		}
		patch.name = title;
	}
	if (slug !== undefined) {
		const wanted = typeof slug === "string" ? generateSlug(slug) : "";
		if (!wanted) return c.json({ success: false, error: "Enter a slug with letters or numbers." }, 400);
		if (await isKbSlugTaken(orgId, "collection", wanted, collectionId)) {
			return c.json({ success: false, error: "Another collection already uses that slug." }, 400);
		}
		patch.slug = wanted;
	}
	if (description !== undefined)
		patch.description = typeof description === "string" ? description.trim() || null : null;
	if (visible !== undefined) {
		if (!isVisibility(visible)) return c.json({ success: false, error: "Invalid visibility" }, 400);
		patch.visible = visible;
	}

	const blocked = await planCheck(orgId, {
		type: "editCollection",
		visibility: current.visible,
		nextVisibility: patch.visible,
	});
	if (blocked) return c.json({ success: false, ...blocked }, 403);

	try {
		const liveBefore = await listLiveKbArticleIds(orgId, { collectionId });
		const collection = await updateKbCollection(orgId, collectionId, patch);
		await broadcastCollections(orgId, sseClientId);
		if (liveBefore.length || (await listLiveKbArticleIds(orgId, { collectionId })).length) {
			await broadcastPublicIndex(orgId);
		}
		return c.json({ success: true, data: collection });
	} catch (err) {
		await recordWideError({
			name: "kb.collection.update.failed",
			error: err,
			code: "KB_COLLECTION_UPDATE_FAILED",
			message: "Failed to update knowledge base collection",
			contextData: { orgId, collectionId },
		});
		return c.json({ success: false, error: "Failed to update collection" }, 500);
	}
});

apiRouteAdminKnowledgeBase.post("/collection/reorder", async (c) => {
	const session = c.get("session");
	const { org_id: orgId, sseClientId, ids } = await c.req.json();

	if (!(await traceOrgPermissionCheck(session?.userId || "", orgId, "knowledgeBase.manageCollections"))) {
		return c.json(denied("reorder collections"), 401);
	}
	if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) {
		return c.json({ success: false, error: "Invalid order" }, 400);
	}
	// Reordering only changes positions; it's allowed even over the plan limit, like deleting.
	if (!(await reorderKbCollections(orgId, ids))) {
		return c.json({ success: false, error: "The collections changed. Refresh and try again." }, 409);
	}
	await broadcastCollections(orgId, sseClientId);
	if ((await listLiveKbArticleIds(orgId)).length) await broadcastPublicIndex(orgId);
	return c.json({ success: true });
});

/** Moves every article in one collection to another, so the first can be deleted. */
apiRouteAdminKnowledgeBase.post("/collection/move-articles", async (c) => {
	const recordWideError = c.get("recordWideError");
	const session = c.get("session");
	const { org_id: orgId, sseClientId, from_collection_id: fromId, to_collection_id: toId } = await c.req.json();

	if (!(await traceOrgPermissionCheck(session?.userId || "", orgId, "knowledgeBase.manageCollections"))) {
		return c.json(denied("move articles between collections"), 401);
	}
	const [from, to] = await Promise.all([getKbCollection(orgId, fromId), getKbCollection(orgId, toId)]);
	if (!from || !to || from.id === to.id) {
		return c.json({ success: false, error: "Choose a different collection to move the articles to." }, 400);
	}

	const articles = await db.query.kbArticle.findMany({
		where: and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.collectionId, from.id)),
		columns: { id: true, visible: true },
	});
	for (const article of articles) {
		const blocked = await planCheck(orgId, {
			type: "editArticle",
			visibility: article.visible,
			collectionVisibility: from.visible,
			targetCollectionVisibility: to.visible,
		});
		if (blocked) return c.json({ success: false, ...blocked }, 403);
	}

	try {
		const movedIds = articles.map((a) => a.id);
		const liveBefore = await listLiveKbArticleIds(orgId, { articleIds: movedIds });
		let position = await nextKbPosition(orgId, to.id);
		for (const article of articles) {
			await updateKbArticle(
				orgId,
				article.id,
				{ collectionId: to.id, position: position++ },
				session?.userId ?? null
			);
		}
		await broadcastArticles(orgId, movedIds, sseClientId);
		if (liveBefore.length || (await listLiveKbArticleIds(orgId, { articleIds: movedIds })).length) {
			await broadcastPublicIndex(orgId);
		}
		return c.json({ success: true, data: { moved: articles.length } });
	} catch (err) {
		await recordWideError({
			name: "kb.collection.move_articles.failed",
			error: err,
			code: "KB_MOVE_ARTICLES_FAILED",
			message: "Failed to move knowledge base articles",
			contextData: { orgId, fromId, toId },
		});
		return c.json({ success: false, error: "Failed to move articles" }, 500);
	}
});

apiRouteAdminKnowledgeBase.delete("/collection/delete", async (c) => {
	const session = c.get("session");
	const { org_id: orgId, sseClientId, collection_id: collectionId } = await c.req.json();

	if (!(await traceOrgPermissionCheck(session?.userId || "", orgId, "knowledgeBase.manageCollections"))) {
		return c.json(denied("delete collections"), 401);
	}
	const result = await deleteKbCollection(orgId, collectionId);
	if (result === "not_found") return c.json({ success: false, error: "Collection not found" }, 404);
	if (result === "not_empty") {
		return c.json(
			{ success: false, error: "Move or delete this collection's articles first.", reason: "not_empty" },
			409
		);
	}
	await broadcastCollections(orgId, sseClientId);
	return c.json({ success: true });
});

// ─── Articles ────────────────────────────────────────────────────────────────

/**
 * Which article an old slug currently redirects to, so the slug field can warn before taking it over (SAY-125).
 * Members only. `data` is null when the slug isn't a redirect.
 */
apiRouteAdminKnowledgeBase.get("/article/slug-redirect", async (c) => {
	const session = c.get("session");
	const orgId = c.req.query("org_id") ?? "";
	if (!orgId || !(await isOrganizationMember(orgId, session?.userId ?? ""))) {
		return c.json(denied("view this knowledge base"), 401);
	}
	const slug = generateSlug(c.req.query("slug") ?? "");
	if (!slug) return c.json({ success: true, data: null });
	return c.json({ success: true, data: await getKbArticleSlugRedirectTarget(orgId, slug) });
});

apiRouteAdminKnowledgeBase.get("/article/:articleId", async (c) => {
	const session = c.get("session");
	const orgId = c.req.query("org_id") ?? "";
	if (!orgId || !(await isOrganizationMember(orgId, session?.userId ?? ""))) {
		return c.json(denied("view this knowledge base"), 401);
	}
	const article = await getKbAdminArticle(orgId, c.req.param("articleId"));
	if (!article) return c.json({ success: false, error: "Article not found" }, 404);
	return c.json({ success: true, data: article });
});

apiRouteAdminKnowledgeBase.post("/article/create", async (c) => {
	const recordWideError = c.get("recordWideError");
	const session = c.get("session");
	const { org_id: orgId, sseClientId, collection_id: collectionId, title, visible } = await c.req.json();

	if (!(await traceOrgPermissionCheck(session?.userId || "", orgId, "knowledgeBase.editDrafts"))) {
		return c.json(denied("create articles"), 401);
	}
	// Untitled is allowed: "New article" creates a blank one and opens it, and the title is filled in there.
	const name = typeof title === "string" ? title.trim() : "";
	if (name.length > 300) {
		return c.json({ success: false, error: "Article titles can be up to 300 characters." }, 400);
	}
	const visibility: Visibility = isVisibility(visible) ? visible : "private";
	if (
		visibility === "public" &&
		!(await traceOrgPermissionCheck(session?.userId || "", orgId, "knowledgeBase.publishDrafts"))
	) {
		return c.json(denied("create public articles"), 401);
	}
	const collection = await getKbCollection(orgId, collectionId);
	if (!collection) return c.json({ success: false, error: "Collection not found" }, 404);

	const blocked = await planCheck(orgId, {
		type: "createArticle",
		visibility,
		collectionVisibility: collection.visible,
	});
	if (blocked) return c.json({ success: false, ...blocked }, 403);

	try {
		// An untitled article's slug is its id until it gets a title (see /article/update).
		const id = randomUUID();
		const article = await createKbArticle({
			id,
			organizationId: orgId,
			collectionId: collection.id,
			title: name,
			slug: name ? await freeSlug(orgId, "article", name) : id,
			visible: visibility,
			position: await nextKbPosition(orgId, collection.id),
			authorId: session?.userId ?? null,
		});
		const row = await getKbAdminArticle(orgId, article.id);
		if (row) broadcast(orgId, sseClientId, "UPDATE_KB_ARTICLES", [row]);
		return c.json({ success: true, data: row });
	} catch (err) {
		await recordWideError({
			name: "kb.article.create.failed",
			error: err,
			code: "KB_ARTICLE_CREATE_FAILED",
			message: "Failed to create knowledge base article",
			contextData: { orgId, collectionId },
		});
		return c.json({ success: false, error: "Failed to create article" }, 500);
	}
});

apiRouteAdminKnowledgeBase.patch("/article/update", async (c) => {
	const recordWideError = c.get("recordWideError");
	const session = c.get("session");
	const userId = session?.userId || "";
	const {
		org_id: orgId,
		sseClientId,
		article_id: articleId,
		title,
		slug,
		visible,
		collection_id,
	} = await c.req.json();

	if (!(await traceOrgPermissionCheck(userId, orgId, "knowledgeBase.editDrafts"))) {
		return c.json(denied("edit articles"), 401);
	}
	const current = await db.query.kbArticle.findFirst({
		where: and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.id, articleId)),
		columns: { id: true, slug: true, visible: true, collectionId: true, publishedAt: true },
		with: { collection: { columns: { visible: true } } },
	});
	if (!current) return c.json({ success: false, error: "Article not found" }, 404);

	const patch: Parameters<typeof updateKbArticle>[2] = {};
	// A published article's new title waits in the draft until the next publish, so editing doesn't change what
	// readers see.
	let draftTitle: string | undefined;
	if (title !== undefined) {
		const name = typeof title === "string" ? title.trim() : "";
		if (name.length > 300) {
			return c.json({ success: false, error: "Article titles can be up to 300 characters." }, 400);
		}
		if (current.publishedAt) draftTitle = name;
		else patch.title = name;
		// First title on an article still using its id as the slug: give it a readable one.
		if (name && slug === undefined && current.slug === current.id) {
			patch.slug = await freeSlug(orgId, "article", name, articleId);
		}
	}
	if (slug !== undefined) {
		const wanted = typeof slug === "string" ? generateSlug(slug) : "";
		if (!wanted) return c.json({ success: false, error: "Enter a slug with letters or numbers." }, 400);
		if (await isKbSlugTaken(orgId, "article", wanted, articleId)) {
			return c.json({ success: false, error: "Another article already uses that slug." }, 400);
		}
		patch.slug = wanted;
	}
	if (visible !== undefined) {
		if (!isVisibility(visible)) return c.json({ success: false, error: "Invalid visibility" }, 400);
		if (
			visible !== current.visible &&
			!(await traceOrgPermissionCheck(userId, orgId, "knowledgeBase.publishDrafts"))
		) {
			return c.json(denied("change an article's visibility"), 401);
		}
		patch.visible = visible;
	}
	let targetCollectionVisibility: Visibility | undefined;
	if (collection_id !== undefined && collection_id !== current.collectionId) {
		const target = await getKbCollection(orgId, collection_id);
		if (!target) return c.json({ success: false, error: "Collection not found" }, 404);
		patch.collectionId = target.id;
		patch.position = await nextKbPosition(orgId, target.id);
		targetCollectionVisibility = target.visible;
	}
	// A published article's slug and collection change what readers see (its URL and where it's listed) straight
	// away, so like visibility they need publish permission.
	const changesLiveDetails =
		(patch.slug !== undefined && patch.slug !== current.slug) || patch.collectionId !== undefined;
	if (
		current.publishedAt &&
		changesLiveDetails &&
		!(await traceOrgPermissionCheck(userId, orgId, "knowledgeBase.publishDrafts"))
	) {
		return c.json(denied("change a published article's slug or collection"), 401);
	}

	const blocked = await planCheck(orgId, {
		type: "editArticle",
		visibility: current.visible,
		collectionVisibility: current.collection.visible,
		nextVisibility: patch.visible,
		targetCollectionVisibility,
	});
	if (blocked) return c.json({ success: false, ...blocked }, 403);

	try {
		// A draft-title-only edit changes nothing readers see, so it skips the public event.
		const changesPublished = Object.keys(patch).length > 0;
		const wasLive = changesPublished && (await isLiveKbArticle(orgId, articleId));
		if (changesPublished) await updateKbArticle(orgId, articleId, patch, userId || null);
		if (draftTitle !== undefined) {
			const draft = await setKbArticleDraftTitle(orgId, articleId, draftTitle, userId || null);
			if (draft) broadcastDraft(orgId, sseClientId, articleId, draft);
		}
		const row = await getKbAdminArticle(orgId, articleId);
		if (row) broadcast(orgId, sseClientId, "UPDATE_KB_ARTICLES", [row]);
		if (changesPublished && (wasLive || (await isLiveKbArticle(orgId, articleId)))) {
			await broadcastPublicArticle(orgId, articleId);
		}
		return c.json({ success: true, data: row });
	} catch (err) {
		await recordWideError({
			name: "kb.article.update.failed",
			error: err,
			code: "KB_ARTICLE_UPDATE_FAILED",
			message: "Failed to update knowledge base article",
			contextData: { orgId, articleId },
		});
		return c.json({ success: false, error: "Failed to update article" }, 500);
	}
});

apiRouteAdminKnowledgeBase.post("/article/reorder", async (c) => {
	const session = c.get("session");
	const { org_id: orgId, sseClientId, collection_id: collectionId, ids } = await c.req.json();

	if (!(await traceOrgPermissionCheck(session?.userId || "", orgId, "knowledgeBase.editDrafts"))) {
		return c.json(denied("reorder articles"), 401);
	}
	if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) {
		return c.json({ success: false, error: "Invalid order" }, 400);
	}
	if (!(await reorderKbArticles(orgId, collectionId, ids))) {
		return c.json({ success: false, error: "The articles changed. Refresh and try again." }, 409);
	}
	await broadcastArticles(orgId, ids, sseClientId);
	if ((await listLiveKbArticleIds(orgId, { articleIds: ids })).length) await broadcastPublicIndex(orgId);
	return c.json({ success: true });
});

/**
 * Called when the author leaves an article they never filled in. Only deletes it if it's still blank, theirs and
 * unpublished, so calling it on every exit is safe; `discarded` says whether anything was removed.
 */
apiRouteAdminKnowledgeBase.post("/article/discard", async (c) => {
	const session = c.get("session");
	const userId = session?.userId || "";
	const { org_id: orgId, sseClientId, article_id: articleId } = await c.req.json();

	if (!(await traceOrgPermissionCheck(userId, orgId, "knowledgeBase.editDrafts"))) {
		return c.json(denied("discard articles"), 401);
	}
	const discarded = await discardBlankKbArticle(orgId, articleId, userId);
	if (discarded) broadcast(orgId, sseClientId, "DELETE_KB_ARTICLE", { id: articleId });
	return c.json({ success: true, data: { discarded } });
});

apiRouteAdminKnowledgeBase.delete("/article/delete", async (c) => {
	const session = c.get("session");
	const { org_id: orgId, sseClientId, article_id: articleId } = await c.req.json();

	if (!(await traceOrgPermissionCheck(session?.userId || "", orgId, "knowledgeBase.manageCollections"))) {
		return c.json(denied("delete articles"), 401);
	}
	const mediaUrls = await listKbArticleMediaUrls(orgId, articleId);
	const wasLive = await isLiveKbArticle(orgId, articleId);
	if (!(await deleteKbArticle(orgId, articleId))) {
		return c.json({ success: false, error: "Article not found" }, 404);
	}
	broadcast(orgId, sseClientId, "DELETE_KB_ARTICLE", { id: articleId });
	if (wasLive) await broadcastPublicArticle(orgId, articleId);
	await removeUnusedKbFiles(c, orgId, session?.userId || "", mediaUrls);
	return c.json({ success: true });
});

// ─── Tags (SAY-121) ──────────────────────────────────────────────────────────

const TAG_NAME_ERROR = "A tag needs a name of up to 100 characters.";

function tagName(value: unknown) {
	const name = typeof value === "string" ? value.trim() : "";
	return name && name.length <= 100 ? name : null;
}

function tagColor(value: unknown) {
	return typeof value === "string" && value.length <= 64 ? value : undefined;
}

apiRouteAdminKnowledgeBase.post("/tag/create", async (c) => {
	const recordWideError = c.get("recordWideError");
	const session = c.get("session");
	const { org_id: orgId, sseClientId, name: rawName, color, visible } = await c.req.json();

	if (!(await traceOrgPermissionCheck(session?.userId || "", orgId, "knowledgeBase.manageTags"))) {
		return c.json(denied("manage tags"), 401);
	}
	const name = tagName(rawName);
	if (!name) return c.json({ success: false, error: TAG_NAME_ERROR }, 400);
	const visibility: Visibility = isVisibility(visible) ? visible : "public";
	const blocked = await planCheck(orgId, { type: "editTag", visibility });
	if (blocked) return c.json({ success: false, ...blocked }, 403);
	if (await isKbTagNameTaken(orgId, name)) {
		return c.json({ success: false, error: "There's already a tag with that name." }, 400);
	}

	try {
		const tag = await createKbTag(orgId, { name, color: tagColor(color) ?? "#cccccc", visible: visibility });
		const tags = await broadcastTags(orgId, sseClientId);
		return c.json({ success: true, data: { tag, tags } });
	} catch (err) {
		await recordWideError({
			name: "kb.tag.create.failed",
			error: err,
			code: "KB_TAG_CREATE_FAILED",
			message: "Failed to create knowledge base tag",
			contextData: { orgId, name },
		});
		return c.json({ success: false, error: "Failed to create tag" }, 500);
	}
});

apiRouteAdminKnowledgeBase.patch("/tag/update", async (c) => {
	const recordWideError = c.get("recordWideError");
	const session = c.get("session");
	const { org_id: orgId, sseClientId, tag_id: tagId, name: rawName, color, visible } = await c.req.json();

	if (!(await traceOrgPermissionCheck(session?.userId || "", orgId, "knowledgeBase.manageTags"))) {
		return c.json(denied("manage tags"), 401);
	}
	const current = await db.query.kbTag.findFirst({
		where: and(eq(schema.kbTag.organizationId, orgId), eq(schema.kbTag.id, tagId)),
	});
	if (!current) return c.json({ success: false, error: "Tag not found" }, 404);

	const patch: { name?: string; color?: string; visible?: Visibility } = {};
	if (rawName !== undefined) {
		const name = tagName(rawName);
		if (!name) return c.json({ success: false, error: TAG_NAME_ERROR }, 400);
		if (name !== current.name && (await isKbTagNameTaken(orgId, name, tagId))) {
			return c.json({ success: false, error: "There's already a tag with that name." }, 400);
		}
		patch.name = name;
	}
	if (color !== undefined) patch.color = tagColor(color);
	if (visible !== undefined) {
		if (!isVisibility(visible)) return c.json({ success: false, error: "Invalid visibility" }, 400);
		patch.visible = visible;
	}
	const blocked = await planCheck(orgId, {
		type: "editTag",
		visibility: current.visible,
		nextVisibility: patch.visible,
	});
	if (blocked) return c.json({ success: false, ...blocked }, 403);

	try {
		const tag = await updateKbTag(orgId, tagId, patch);
		const tags = await broadcastTags(orgId, sseClientId);
		// Article rows carry their tags' name, color and visibility.
		await broadcastArticles(orgId, await listKbTagArticleIds(orgId, tagId), sseClientId);
		const wasOrIsPublic = current.visible === "public" || tag?.visible === "public";
		if (wasOrIsPublic && (await listLiveKbArticleIds(orgId, { tagId })).length) await broadcastPublicIndex(orgId);
		return c.json({ success: true, data: { tag, tags } });
	} catch (err) {
		await recordWideError({
			name: "kb.tag.update.failed",
			error: err,
			code: "KB_TAG_UPDATE_FAILED",
			message: "Failed to update knowledge base tag",
			contextData: { orgId, tagId },
		});
		return c.json({ success: false, error: "Failed to update tag" }, 500);
	}
});

apiRouteAdminKnowledgeBase.delete("/tag/delete", async (c) => {
	const recordWideError = c.get("recordWideError");
	const session = c.get("session");
	const { org_id: orgId, sseClientId, tag_id: tagId } = await c.req.json();

	if (!(await traceOrgPermissionCheck(session?.userId || "", orgId, "knowledgeBase.manageTags"))) {
		return c.json(denied("manage tags"), 401);
	}
	try {
		const current = await db.query.kbTag.findFirst({
			where: and(eq(schema.kbTag.organizationId, orgId), eq(schema.kbTag.id, tagId)),
			columns: { visible: true },
		});
		const wasShown = current?.visible === "public" && (await listLiveKbArticleIds(orgId, { tagId })).length > 0;
		const result = await deleteKbTag(orgId, tagId);
		if (!result) return c.json({ success: false, error: "Tag not found" }, 404);
		const tags = await broadcastTags(orgId, sseClientId);
		await broadcastArticles(orgId, result.articleIds, sseClientId);
		if (wasShown) await broadcastPublicIndex(orgId);
		return c.json({ success: true, data: { tags, articleIds: result.articleIds } });
	} catch (err) {
		await recordWideError({
			name: "kb.tag.delete.failed",
			error: err,
			code: "KB_TAG_DELETE_FAILED",
			message: "Failed to delete knowledge base tag",
			contextData: { orgId, tagId },
		});
		return c.json({ success: false, error: "Failed to delete tag" }, 500);
	}
});

/** Replaces an article's tags. */
apiRouteAdminKnowledgeBase.post("/article/tags", async (c) => {
	const recordWideError = c.get("recordWideError");
	const session = c.get("session");
	const userId = session?.userId || "";
	const { org_id: orgId, sseClientId, article_id: articleId, tag_ids: tagIds } = await c.req.json();

	if (!(await traceOrgPermissionCheck(userId, orgId, "knowledgeBase.editDrafts"))) {
		return c.json(denied("edit articles"), 401);
	}
	if (!Array.isArray(tagIds) || !tagIds.every((id) => typeof id === "string")) {
		return c.json({ success: false, error: "tag_ids must be a list of tag ids" }, 400);
	}
	const check = await articlePlanCheck(orgId, articleId);
	if (check) return c.json({ success: false, ...check.body }, check.status);

	try {
		await setKbArticleTags(orgId, articleId, tagIds, userId || null);
	} catch (err) {
		if (err instanceof Error && err.message === "Tag not found in this organization") {
			return c.json({ success: false, error: "One of those tags doesn't exist." }, 400);
		}
		await recordWideError({
			name: "kb.article.tags.failed",
			error: err,
			code: "KB_ARTICLE_TAGS_FAILED",
			message: "Failed to set knowledge base article tags",
			contextData: { orgId, articleId },
		});
		return c.json({ success: false, error: "Failed to update tags" }, 500);
	}
	const row = await getKbAdminArticle(orgId, articleId);
	if (row) broadcast(orgId, sseClientId, "UPDATE_KB_ARTICLES", [row]);
	if (await isLiveKbArticle(orgId, articleId)) await broadcastPublicArticle(orgId, articleId);
	return c.json({ success: true, data: row });
});

// ─── Drafts (SAY-122) ────────────────────────────────────────────────────────

/** Drafts larger than this are rejected; the editor never gets near it in normal use. */
const MAX_DRAFT_BYTES = 2_000_000;

apiRouteAdminKnowledgeBase.get("/article/:articleId/draft", async (c) => {
	const session = c.get("session");
	const orgId = c.req.query("org_id") ?? "";
	if (!orgId || !(await isOrganizationMember(orgId, session?.userId ?? ""))) {
		return c.json(denied("view this knowledge base"), 401);
	}
	const draft = await getKbArticleDraft(orgId, c.req.param("articleId"));
	if (!draft) return c.json({ success: false, error: "Article not found" }, 404);
	return c.json({ success: true, data: draft });
});

/**
 * Saves the shared draft. `base_revision` is the revision the editor started from; if someone saved since, nothing
 * is written and the reply is a 409 with their draft, so the editor can ask what to keep.
 */
apiRouteAdminKnowledgeBase.post("/article/draft/save", async (c) => {
	const recordWideError = c.get("recordWideError");
	const session = c.get("session");
	const userId = session?.userId || "";
	const {
		org_id: orgId,
		sseClientId,
		article_id: articleId,
		content,
		base_revision: baseRevision,
	} = await c.req.json();

	if (!(await traceOrgPermissionCheck(userId, orgId, "knowledgeBase.editDrafts"))) {
		return c.json(denied("edit articles"), 401);
	}
	if (!content || typeof content !== "object" || content.type !== "doc" || typeof baseRevision !== "number") {
		return c.json({ success: false, error: "Invalid draft" }, 400);
	}
	if (JSON.stringify(content).length > MAX_DRAFT_BYTES) {
		return c.json({ success: false, error: "This article is too large to save." }, 413);
	}
	const check = await articlePlanCheck(orgId, articleId);
	if (check) return c.json({ success: false, ...check.body }, check.status);

	try {
		const result = await saveKbArticleDraft(orgId, articleId, content, baseRevision, userId || null);
		if (!result.ok) {
			if (result.reason === "not_found") return c.json({ success: false, error: "Article not found" }, 404);
			return c.json(
				{
					success: false,
					reason: "conflict",
					error: "Someone else saved this draft since you loaded it.",
					data: result.draft,
				},
				409
			);
		}
		const { draft } = result;
		broadcastDraft(orgId, sseClientId, articleId, draft);
		await broadcastArticles(orgId, [articleId], sseClientId);
		return c.json({ success: true, data: { revision: draft.revision, updatedAt: draft.updatedAt } });
	} catch (err) {
		await recordWideError({
			name: "kb.draft.save.failed",
			error: err,
			code: "KB_DRAFT_SAVE_FAILED",
			message: "Failed to save knowledge base draft",
			contextData: { orgId, articleId },
		});
		return c.json({ success: false, error: "Failed to save draft" }, 500);
	}
});

/** Throws away unpublished edits: the draft goes back to the published content. */
apiRouteAdminKnowledgeBase.post("/article/draft/discard", async (c) => {
	const session = c.get("session");
	const userId = session?.userId || "";
	const { org_id: orgId, sseClientId, article_id: articleId } = await c.req.json();

	if (!(await traceOrgPermissionCheck(userId, orgId, "knowledgeBase.editDrafts"))) {
		return c.json(denied("edit articles"), 401);
	}
	// Includes the published copy and versions, which are still in use and so are never removed below.
	const mediaUrls = await listKbArticleMediaUrls(orgId, articleId);
	const draft = await discardKbArticleDraft(orgId, articleId, userId || null);
	if (!draft) return c.json({ success: false, error: "This article hasn't been published yet." }, 400);
	broadcastDraft(orgId, sseClientId, articleId, draft);
	await broadcastArticles(orgId, [articleId], sseClientId);
	await removeUnusedKbFiles(c, orgId, userId, mediaUrls);
	return c.json({ success: true, data: { content: draft.content, title: draft.title, revision: draft.revision } });
});

/**
 * Presence: says which article's draft this tab has open (`article_id`, or null on leaving), so the other editors
 * can show who else is there. Kept on the tab's SSE connection (`setClientViewing`), so it clears itself when the tab
 * disconnects. Replies with who has the draft open now, this user included.
 */
apiRouteAdminKnowledgeBase.post("/article/presence", async (c) => {
	const session = c.get("session");
	const userId = session?.userId || "";
	const { org_id: orgId, sseClientId, article_id: articleId, seq } = await c.req.json();

	if (typeof orgId !== "string" || typeof sseClientId !== "string" || !Number.isSafeInteger(seq)) {
		return c.json({ success: false, error: "Invalid request" }, 400);
	}
	if (articleId !== null && typeof articleId !== "string") {
		return c.json({ success: false, error: "Invalid request" }, 400);
	}
	if (articleId) {
		const article = await db.query.kbArticle.findFirst({
			where: and(eq(schema.kbArticle.organizationId, orgId), eq(schema.kbArticle.id, articleId)),
			columns: { id: true },
		});
		if (!article) return c.json({ success: false, error: "Article not found" }, 404);
	}
	// The connection itself is the membership check: only members join the org's knowledgeBase room.
	const userIds = setClientViewing(sseClientId, userId, orgId, KB_ROOM, articleId, seq);
	if (!userIds) return c.json({ success: false, error: "Not connected" }, 409);
	return c.json({ success: true, data: { userIds } });
});

// ─── Publishing (SAY-123) ────────────────────────────────────────────────────

/**
 * Publishes the draft. `revision` is the draft revision the publisher was looking at; if someone saved since, nothing
 * goes live and the reply is a 409 so they can check the newer draft first.
 */
apiRouteAdminKnowledgeBase.post("/article/publish", async (c) => {
	const recordWideError = c.get("recordWideError");
	const session = c.get("session");
	const userId = session?.userId || "";
	const { org_id: orgId, sseClientId, article_id: articleId, revision } = await c.req.json();

	if (!(await traceOrgPermissionCheck(userId, orgId, "knowledgeBase.publishDrafts"))) {
		return c.json(denied("publish articles"), 401);
	}
	if (typeof revision !== "number") return c.json({ success: false, error: "Invalid revision" }, 400);
	const check = await articlePlanCheck(orgId, articleId);
	if (check) return c.json({ success: false, ...check.body }, check.status);

	try {
		const result = await publishKbArticle(orgId, articleId, userId || null, revision);
		if (!result.ok) {
			if (result.reason === "not_found") return c.json({ success: false, error: "Article not found" }, 404);
			if (result.reason === "empty") {
				return c.json({ success: false, error: "Write something before publishing." }, 400);
			}
			return c.json(
				{
					success: false,
					reason: "conflict",
					error: "The draft changed since you loaded it. Check the latest changes, then publish again.",
				},
				409
			);
		}
		await broadcastArticles(orgId, [articleId], sseClientId);
		if (await isLiveKbArticle(orgId, articleId)) await broadcastPublicArticle(orgId, articleId);
		return c.json({ success: true, data: await getKbAdminArticle(orgId, articleId) });
	} catch (err) {
		await recordWideError({
			name: "kb.article.publish.failed",
			error: err,
			code: "KB_ARTICLE_PUBLISH_FAILED",
			message: "Failed to publish knowledge base article",
			contextData: { orgId, articleId },
		});
		return c.json({ success: false, error: "Failed to publish article" }, 500);
	}
});

/** Takes the article off the public page. The draft and its versions are kept. */
apiRouteAdminKnowledgeBase.post("/article/unpublish", async (c) => {
	const session = c.get("session");
	const userId = session?.userId || "";
	const { org_id: orgId, sseClientId, article_id: articleId } = await c.req.json();

	if (!(await traceOrgPermissionCheck(userId, orgId, "knowledgeBase.publishDrafts"))) {
		return c.json(denied("unpublish articles"), 401);
	}
	const wasLive = await isLiveKbArticle(orgId, articleId);
	const row = await unpublishKbArticle(orgId, articleId);
	if (!row) return c.json({ success: false, error: "Article not found" }, 404);
	await broadcastArticles(orgId, [articleId], sseClientId);
	if (wasLive) await broadcastPublicArticle(orgId, articleId);
	return c.json({ success: true, data: await getKbAdminArticle(orgId, articleId) });
});

// ─── History (SAY-124) ───────────────────────────────────────────────────────

/** Published versions (no content) and detail changes, newest first. */
apiRouteAdminKnowledgeBase.get("/article/:articleId/history", async (c) => {
	const session = c.get("session");
	const orgId = c.req.query("org_id") ?? "";
	if (!orgId || !(await isOrganizationMember(orgId, session?.userId ?? ""))) {
		return c.json(denied("view this knowledge base"), 401);
	}
	const articleId = c.req.param("articleId");
	const [versions, changes] = await Promise.all([
		listKbArticleVersions(orgId, articleId),
		listKbArticleChanges(orgId, articleId),
	]);
	return c.json({ success: true, data: { versions, changes } });
});

/** One published version with its content, to view or compare. */
apiRouteAdminKnowledgeBase.get("/article/:articleId/version/:version", async (c) => {
	const session = c.get("session");
	const orgId = c.req.query("org_id") ?? "";
	if (!orgId || !(await isOrganizationMember(orgId, session?.userId ?? ""))) {
		return c.json(denied("view this knowledge base"), 401);
	}
	const version = Number(c.req.param("version"));
	if (!Number.isInteger(version)) return c.json({ success: false, error: "Invalid version" }, 400);
	const row = await getKbArticleVersion(orgId, c.req.param("articleId"), version);
	if (!row) return c.json({ success: false, error: "Version not found" }, 404);
	return c.json({ success: true, data: row });
});

/** Copies a published version into the draft. Nothing goes live until the draft is published. */
apiRouteAdminKnowledgeBase.post("/article/restore", async (c) => {
	const session = c.get("session");
	const userId = session?.userId || "";
	const { org_id: orgId, sseClientId, article_id: articleId, version } = await c.req.json();

	if (!(await traceOrgPermissionCheck(userId, orgId, "knowledgeBase.editDrafts"))) {
		return c.json(denied("edit articles"), 401);
	}
	if (!Number.isInteger(version)) return c.json({ success: false, error: "Invalid version" }, 400);
	const check = await articlePlanCheck(orgId, articleId);
	if (check) return c.json({ success: false, ...check.body }, check.status);

	const draft = await restoreKbArticleVersion(orgId, articleId, version, userId || null);
	if (!draft) return c.json({ success: false, error: "Version not found" }, 404);
	broadcastDraft(orgId, sseClientId, articleId, draft);
	await broadcastArticles(orgId, [articleId], sseClientId);
	// The article row too: restoring what's live leaves the draft unchanged, and this tab isn't sent the broadcast.
	return c.json({
		success: true,
		data: {
			content: draft.content,
			title: draft.title,
			revision: draft.revision,
			article: await getKbAdminArticle(orgId, articleId),
		},
	});
});

// ─── Feedback (SAY-128) ──────────────────────────────────────────────────────

/** Readers' votes and messages on one article, newest first. Members only. */
apiRouteAdminKnowledgeBase.get("/article/:articleId/feedback", async (c) => {
	const session = c.get("session");
	const orgId = c.req.query("org_id") ?? "";
	if (!orgId || !(await isOrganizationMember(orgId, session?.userId ?? ""))) {
		return c.json(denied("view this knowledge base"), 401);
	}
	return c.json({ success: true, data: await listKbArticleFeedback(orgId, c.req.param("articleId")) });
});

/** Removes one vote and its message. */
apiRouteAdminKnowledgeBase.delete("/feedback/delete", async (c) => {
	const session = c.get("session");
	const userId = session?.userId || "";
	const { org_id: orgId, sseClientId, feedback_id: feedbackId } = await c.req.json();

	if (!(await traceOrgPermissionCheck(userId, orgId, "moderation.manageVotes"))) {
		return c.json(denied("remove feedback"), 401);
	}
	const articleId = await deleteKbArticleFeedback(orgId, feedbackId);
	if (!articleId) return c.json({ success: false, error: "Feedback not found" }, 404);
	broadcast(orgId, sseClientId, "UPDATE_KB_FEEDBACK", { articleId });
	await broadcastArticles(orgId, [articleId], sseClientId);
	return c.json({ success: true });
});

// ─── Reader votes (SAY-128, public) ──────────────────────────────────────────

/** Votes and messages a reader can send per organization per minute. */
const READER_VOTE_RATE_LIMIT = 20;

/**
 * Who is voting, identified like task votes: the user id when signed in, otherwise a hash of IP and user agent (no IP
 * is stored).
 */
function getReader(c: Context<AppEnv>): KbFeedbackReader {
	const userId = c.get("session")?.userId ?? null;
	if (userId) return { userId, anonHash: null };
	const ip = getClientIP(c.req.raw);
	return { userId: null, anonHash: getAnonHash(ip, c.req.header("user-agent") ?? "unknown") };
}

/** The article, when the organization serves its knowledge base publicly and the article is public. */
async function findPublicArticle(orgId: string, articleId: string) {
	if (!orgId || !articleId) return null;
	if (!(await orgServesPublicKb(orgId))) return null;
	return getPublicKbArticleById(orgId, articleId);
}

/** The reader's own vote and message on a public article (null when they haven't voted). Works signed out. */
apiRouteAdminKnowledgeBase.get("/public/article/:articleId/vote", async (c) => {
	const orgId = c.req.query("org_id") ?? "";
	const articleId = c.req.param("articleId");
	if (!(await findPublicArticle(orgId, articleId))) {
		return c.json({ success: false, error: "Article not found" }, 404);
	}
	return c.json({ success: true, data: await getKbArticleFeedbackByReader(articleId, getReader(c)) });
});

/**
 * Votes on a public article, with an optional message. `direction: null` removes the reader's vote. Voting again
 * replaces the earlier vote and message. Works signed out; blocked users can't vote.
 */
apiRouteAdminKnowledgeBase.post("/public/article/:articleId/vote", async (c) => {
	const articleId = c.req.param("articleId");
	const body = (await c.req.json().catch(() => null)) as {
		org_id?: unknown;
		direction?: unknown;
		message?: unknown;
	} | null;
	const orgId = typeof body?.org_id === "string" ? body.org_id : "";
	const direction = body?.direction;
	const message = typeof body?.message === "string" ? body.message.trim() : "";

	if (direction !== "up" && direction !== "down" && direction !== null) {
		return c.json({ success: false, error: "direction must be up, down or null" }, 400);
	}
	if (message.length > KB_FEEDBACK_MAX_LENGTH) {
		return c.json({ success: false, error: `Feedback can be at most ${KB_FEEDBACK_MAX_LENGTH} characters.` }, 400);
	}
	if (!(await findPublicArticle(orgId, articleId))) {
		return c.json({ success: false, error: "Article not found" }, 404);
	}

	const reader = getReader(c);
	if (reader.userId && (await getBlockedUserIds(orgId)).includes(reader.userId)) {
		return c.json({ success: false, error: "You do not have permission to perform this action." }, 403);
	}
	const limit = await checkFixedWindowRateLimit(
		`kb:vote:${orgId}:${reader.userId ?? reader.anonHash}`,
		READER_VOTE_RATE_LIMIT
	);
	if (!limit.allowed) {
		c.header("Retry-After", String(limit.retryAfterSeconds ?? 60));
		return c.json({ success: false, error: "Too many votes. Try again in a minute." }, 429);
	}

	try {
		let data: { direction: "up" | "down"; message: string | null } | null = null;
		if (direction === null) {
			await deleteKbArticleFeedbackByReader(articleId, reader);
		} else {
			const row = await upsertKbArticleFeedback({
				organizationId: orgId,
				articleId,
				direction,
				message: message || null,
				...reader,
			});
			if (!row) throw new Error("Vote upsert returned no row");
			data = { direction: row.direction, message: row.message };
		}

		broadcast(orgId, undefined, "UPDATE_KB_FEEDBACK", { articleId });
		await broadcastArticles(orgId, [articleId]);
		return c.json({ success: true, data });
	} catch (err) {
		await c.get("recordWideError")({
			name: "kb.feedback.vote.failed",
			error: err,
			code: "KB_FEEDBACK_VOTE_FAILED",
			message: "Failed to save an article vote",
			contextData: { orgId, articleId },
		});
		return c.json({ success: false, error: "Failed to save your vote" }, 500);
	}
});

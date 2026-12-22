import {
	createKbArticle,
	createKbCollection,
	db,
	discardBlankKbArticle,
	deleteKbArticle,
	deleteKbCollection,
	getKbAdminArticle,
	getKbAdminArticles,
	getKbCollection,
	getKbUsage,
	isKbSlugTaken,
	isOrganizationMember,
	listKbArticlesForAdmin,
	listKbCollections,
	listKbTags,
	nextKbPosition,
	reorderKbArticles,
	reorderKbCollections,
	schema,
	updateKbArticle,
	updateKbCollection,
} from "@repo/database";
import { checkKnowledgeBaseWrite, type KbWriteAction } from "@repo/edition";
import { generateSlug } from "@repo/util";
import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import type { AppEnv } from "@/index";
import { findClientBysseId, sseBroadcastToRoom } from "@/routes/events";
import type { ServerEventBaseMessage } from "@/routes/events/types";
import { traceOrgPermissionCheck } from "@/util";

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
 *  - articles (create, rename, move, reorder): knowledgeBase.editDrafts
 *  - article visibility: knowledgeBase.publishDrafts as well, since it changes what's public
 *  - deleting an article: knowledgeBase.manageCollections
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

async function broadcastCollections(orgId: string, sseClientId?: string) {
	broadcast(orgId, sseClientId, "UPDATE_KB_COLLECTIONS", await listKbCollections(orgId));
}

async function broadcastArticles(orgId: string, articleIds: string[], sseClientId?: string) {
	const articles = await getKbAdminArticles(orgId, articleIds);
	if (articles.length) broadcast(orgId, sseClientId, "UPDATE_KB_ARTICLES", articles);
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
		const collection = await updateKbCollection(orgId, collectionId, patch);
		await broadcastCollections(orgId, sseClientId);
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
		let position = await nextKbPosition(orgId, to.id);
		for (const article of articles) {
			await updateKbArticle(
				orgId,
				article.id,
				{ collectionId: to.id, position: position++ },
				session?.userId ?? null
			);
		}
		await broadcastArticles(
			orgId,
			articles.map((a) => a.id),
			sseClientId
		);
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
		columns: { id: true, slug: true, visible: true, collectionId: true },
		with: { collection: { columns: { visible: true } } },
	});
	if (!current) return c.json({ success: false, error: "Article not found" }, 404);

	const patch: Parameters<typeof updateKbArticle>[2] = {};
	if (title !== undefined) {
		const name = typeof title === "string" ? title.trim() : "";
		if (name.length > 300) {
			return c.json({ success: false, error: "Article titles can be up to 300 characters." }, 400);
		}
		patch.title = name;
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

	const blocked = await planCheck(orgId, {
		type: "editArticle",
		visibility: current.visible,
		collectionVisibility: current.collection.visible,
		nextVisibility: patch.visible,
		targetCollectionVisibility,
	});
	if (blocked) return c.json({ success: false, ...blocked }, 403);

	try {
		await updateKbArticle(orgId, articleId, patch, userId || null);
		const row = await getKbAdminArticle(orgId, articleId);
		if (row) broadcast(orgId, sseClientId, "UPDATE_KB_ARTICLES", [row]);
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
	if (!(await deleteKbArticle(orgId, articleId))) {
		return c.json({ success: false, error: "Article not found" }, 404);
	}
	broadcast(orgId, sseClientId, "DELETE_KB_ARTICLE", { id: articleId });
	return c.json({ success: true });
});

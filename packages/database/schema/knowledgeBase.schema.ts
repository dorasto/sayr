import { randomUUID } from "node:crypto";
import { relations, sql } from "drizzle-orm";
import * as v from "drizzle-orm/pg-core";
import { pgTable as table } from "drizzle-orm/pg-core";
import type { NodeJSON } from ".";
import { user } from "./auth";
import { organization } from "./organization.schema";

// Reuses the existing "visible" PostgreSQL enum (same as task.visible). Defined here, like label.schema.ts does, because
// importing it from task.schema.ts hits a circular import.
const kbVisibleEnum = v.pgEnum("visible", ["public", "private"]);

const tsvector = v.customType<{ data: string }>({
	dataType() {
		return "tsvector";
	},
});

/**
 * Search text for a ProseKit document column: every `text` value in the JSON (so node types and attributes such as
 * link URLs are left out). Postgres keeps it up to date itself, whichever code path writes the content.
 */
function contentSearchVector(column: string, weight: "A" | "B") {
	return sql.raw(
		`setweight(to_tsvector('english', coalesce(jsonb_path_query_array("${column}", 'strict $.**.text'), '[]'::jsonb)), '${weight}')`
	);
}

/*
 * Knowledge base (SAY-116). An organization's knowledge base holds collections; collections hold articles.
 *
 * An article has one shared draft (`kb_article_draft`) and, once published, a published copy on the article row
 * itself. Every publish also writes a full snapshot to `kb_article_version`. An article is public only when it is
 * published, public, and in a public collection — see `isKbArticlePublic` / `kbArticlePublicWhere`.
 */

export const kbCollection = table(
	"kb_collection",
	{
		id: v
			.text("id")
			.primaryKey()
			.$defaultFn(() => randomUUID()),
		organizationId: v
			.text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		name: v.varchar("name", { length: 200 }).notNull(),
		slug: v.text("slug").notNull(),
		description: v.text("description"),
		visible: kbVisibleEnum("visible").default("private").notNull(),
		position: v.integer("position").notNull().default(0),
		createdBy: v.text("created_by").references(() => user.id, { onDelete: "set null" }),
		createdAt: v.timestamp("created_at").$defaultFn(() => new Date()),
		updatedAt: v.timestamp("updated_at").$defaultFn(() => new Date()),
	},
	(t) => [
		v.unique("kb_collection_org_slug_unique").on(t.organizationId, t.slug),
		v.index("idx_kb_collection_org_position").on(t.organizationId, t.position),
	]
);

export type kbCollectionType = typeof kbCollection.$inferSelect;

export const kbArticle = table(
	"kb_article",
	{
		id: v
			.text("id")
			.primaryKey()
			.$defaultFn(() => randomUUID()),
		organizationId: v
			.text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		// Required. "no action" rather than cascade: deleting a collection that still has articles fails, so articles
		// are never removed as a side effect. Unlike "restrict", it is checked at the end of the statement, so deleting
		// the organization (which cascades to both tables) still works.
		collectionId: v
			.text("collection_id")
			.notNull()
			.references(() => kbCollection.id, { onDelete: "no action" }),
		title: v.varchar("title", { length: 300 }).notNull(),
		slug: v.text("slug").notNull(),
		visible: kbVisibleEnum("visible").default("private").notNull(),
		position: v.integer("position").notNull().default(0),
		// Kept when the author deletes their account; the article stays, unattributed.
		authorId: v.text("author_id").references(() => user.id, { onDelete: "set null" }),
		// Published copy. Null until the first publish, and again after an unpublish.
		publishedContent: v.jsonb("published_content").$type<NodeJSON>(),
		publishedAt: v.timestamp("published_at"),
		publishedBy: v.text("published_by").references(() => user.id, { onDelete: "set null" }),
		// Latest published version number; 0 when never published.
		publishedVersion: v.integer("published_version").notNull().default(0),
		// Title (weight A) and published text (weight B), for `searchKbArticles`. Generated: never written directly.
		searchVector: tsvector("search_vector").generatedAlwaysAs(
			sql`setweight(to_tsvector('english', coalesce("title", '')), 'A') || ${contentSearchVector("published_content", "B")}`
		),
		createdAt: v.timestamp("created_at").$defaultFn(() => new Date()),
		updatedAt: v.timestamp("updated_at").$defaultFn(() => new Date()),
	},
	(t) => [
		v.unique("kb_article_org_slug_unique").on(t.organizationId, t.slug),
		v.index("idx_kb_article_search").using("gin", t.searchVector),
		v.index("idx_kb_article_collection_position").on(t.collectionId, t.position),
		v.index("idx_kb_article_org_published").on(t.organizationId, t.publishedAt),
		v.index("idx_kb_article_author").on(t.authorId),
		// Published content and date are set together.
		v.check("chk_kb_article_published", sql`(${t.publishedContent} is null) = (${t.publishedAt} is null)`),
	]
);

export type kbArticleType = typeof kbArticle.$inferSelect;

/**
 * The article's single shared draft. `revision` goes up by one on every save; a save carries the revision it was
 * based on and is rejected if the row has moved on, so two editors cannot silently overwrite each other.
 */
export const kbArticleDraft = table(
	"kb_article_draft",
	{
		articleId: v
			.text("article_id")
			.primaryKey()
			.references(() => kbArticle.id, { onDelete: "cascade" }),
		organizationId: v
			.text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		content: v.jsonb("content").$type<NodeJSON>(),
		// A title change waiting to be published; null when it's the live title. Only used once the article has been
		// published: before that nothing is live, so the article's own title is edited directly.
		title: v.varchar("title", { length: 300 }),
		revision: v.integer("revision").notNull().default(0),
		updatedBy: v.text("updated_by").references(() => user.id, { onDelete: "set null" }),
		updatedAt: v.timestamp("updated_at").$defaultFn(() => new Date()),
		// Pending title and draft text, so admin search finds unpublished work. Generated: never written directly.
		searchVector: tsvector("search_vector").generatedAlwaysAs(
			sql`setweight(to_tsvector('english', coalesce("title", '')), 'A') || ${contentSearchVector("content", "B")}`
		),
	},
	(t) => [v.index("idx_kb_article_draft_search").using("gin", t.searchVector)]
);

export type kbArticleDraftType = typeof kbArticleDraft.$inferSelect;

/** Full snapshot of an article at each publish. */
export const kbArticleVersion = table(
	"kb_article_version",
	{
		id: v
			.text("id")
			.primaryKey()
			.$defaultFn(() => randomUUID()),
		organizationId: v
			.text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		articleId: v
			.text("article_id")
			.notNull()
			.references(() => kbArticle.id, { onDelete: "cascade" }),
		version: v.integer("version").notNull(),
		title: v.varchar("title", { length: 300 }).notNull(),
		content: v.jsonb("content").$type<NodeJSON>().notNull(),
		publishedBy: v.text("published_by").references(() => user.id, { onDelete: "set null" }),
		publishedAt: v.timestamp("published_at").$defaultFn(() => new Date()),
	},
	(t) => [v.unique("kb_article_version_unique").on(t.articleId, t.version)]
);

export type kbArticleVersionType = typeof kbArticleVersion.$inferSelect;

export const kbArticleChangeFieldEnum = v.pgEnum("kb_article_change_field", [
	"visibility",
	"tags",
	"collection",
	"title",
	"slug",
]);

/** Who changed an article's metadata, and when. Content changes are covered by drafts and versions instead. */
export const kbArticleChange = table(
	"kb_article_change",
	{
		id: v
			.text("id")
			.primaryKey()
			.$defaultFn(() => randomUUID()),
		organizationId: v
			.text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		articleId: v
			.text("article_id")
			.notNull()
			.references(() => kbArticle.id, { onDelete: "cascade" }),
		actorId: v.text("actor_id").references(() => user.id, { onDelete: "set null" }),
		field: kbArticleChangeFieldEnum("field").notNull(),
		fromValue: v.jsonb("from_value"),
		toValue: v.jsonb("to_value"),
		createdAt: v.timestamp("created_at").$defaultFn(() => new Date()),
	},
	(t) => [v.index("idx_kb_article_change_article").on(t.articleId, t.createdAt)]
);

export type kbArticleChangeType = typeof kbArticleChange.$inferSelect;

/** Knowledge base tags. Separate from task and release labels. */
export const kbTag = table(
	"kb_tag",
	{
		id: v
			.text("id")
			.primaryKey()
			.$defaultFn(() => randomUUID()),
		organizationId: v
			.text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		name: v.varchar("name", { length: 100 }).notNull(),
		color: v.varchar("color").default("#cccccc"),
		// Private tags are only shown to members: never on the public knowledge base or in the unauthenticated API.
		visible: kbVisibleEnum("visible").default("public").notNull(),
		createdAt: v.timestamp("created_at").$defaultFn(() => new Date()),
	},
	(t) => [v.unique("kb_tag_org_name_unique").on(t.organizationId, t.name)]
);

export type kbTagType = typeof kbTag.$inferSelect;

export const kbArticleTag = table(
	"kb_article_tag",
	{
		id: v
			.text("id")
			.primaryKey()
			.$defaultFn(() => randomUUID()),
		organizationId: v
			.text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		articleId: v
			.text("article_id")
			.notNull()
			.references(() => kbArticle.id, { onDelete: "cascade" }),
		tagId: v
			.text("tag_id")
			.notNull()
			.references(() => kbTag.id, { onDelete: "cascade" }),
	},
	(t) => [v.unique("kb_article_tag_unique").on(t.articleId, t.tagId), v.index("idx_kb_article_tag_tag").on(t.tagId)]
);

export type kbArticleTagType = typeof kbArticleTag.$inferSelect;

export const kbSlugKindEnum = v.pgEnum("kb_slug_kind", ["collection", "article"]);

/** An old slug that should redirect to a collection or article's current one. */
export const kbSlugRedirect = table(
	"kb_slug_redirect",
	{
		id: v
			.text("id")
			.primaryKey()
			.$defaultFn(() => randomUUID()),
		organizationId: v
			.text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		kind: kbSlugKindEnum("kind").notNull(),
		fromSlug: v.text("from_slug").notNull(),
		collectionId: v.text("collection_id").references(() => kbCollection.id, { onDelete: "cascade" }),
		articleId: v.text("article_id").references(() => kbArticle.id, { onDelete: "cascade" }),
		createdAt: v.timestamp("created_at").$defaultFn(() => new Date()),
	},
	(t) => [
		v.unique("kb_slug_redirect_unique").on(t.organizationId, t.kind, t.fromSlug),
		// Exactly the kind's own target column is set.
		v.check(
			"chk_kb_slug_redirect_target",
			sql`(${t.kind} = 'collection') = (${t.collectionId} is not null) and (${t.kind} = 'article') = (${t.articleId} is not null)`
		),
	]
);

export type kbSlugRedirectType = typeof kbSlugRedirect.$inferSelect;

export const kbVoteDirectionEnum = v.pgEnum("kb_vote_direction", ["up", "down"]);

/**
 * A reader's vote on an article, with an optional message. One per reader per article; voting again replaces it.
 * Readers are identified the same way as `task_vote`: a user id when signed in, otherwise an anonymous hash.
 * Only organization members can read these.
 */
export const kbArticleFeedback = table(
	"kb_article_feedback",
	{
		id: v
			.text("id")
			.primaryKey()
			.$defaultFn(() => randomUUID()),
		organizationId: v
			.text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		articleId: v
			.text("article_id")
			.notNull()
			.references(() => kbArticle.id, { onDelete: "cascade" }),
		direction: kbVoteDirectionEnum("direction").notNull(),
		message: v.text("message"),
		userId: v.text("user_id").references(() => user.id, { onDelete: "set null" }),
		anonHash: v.text("anon_hash"),
		createdAt: v.timestamp("created_at").$defaultFn(() => new Date()),
		updatedAt: v.timestamp("updated_at").$defaultFn(() => new Date()),
	},
	(t) => [
		v.unique("kb_article_feedback_user_unique").on(t.articleId, t.userId),
		v.unique("kb_article_feedback_anon_unique").on(t.articleId, t.anonHash),
		v.index("idx_kb_article_feedback_article").on(t.articleId, t.createdAt),
	]
);

export type kbArticleFeedbackType = typeof kbArticleFeedback.$inferSelect;

export const kbCollectionRelations = relations(kbCollection, ({ one, many }) => ({
	organization: one(organization, { fields: [kbCollection.organizationId], references: [organization.id] }),
	createdBy: one(user, { fields: [kbCollection.createdBy], references: [user.id] }),
	articles: many(kbArticle),
}));

export const kbArticleRelations = relations(kbArticle, ({ one, many }) => ({
	organization: one(organization, { fields: [kbArticle.organizationId], references: [organization.id] }),
	collection: one(kbCollection, { fields: [kbArticle.collectionId], references: [kbCollection.id] }),
	author: one(user, { fields: [kbArticle.authorId], references: [user.id], relationName: "kbArticleAuthor" }),
	publishedBy: one(user, {
		fields: [kbArticle.publishedBy],
		references: [user.id],
		relationName: "kbArticlePublishedBy",
	}),
	draft: one(kbArticleDraft, { fields: [kbArticle.id], references: [kbArticleDraft.articleId] }),
	versions: many(kbArticleVersion),
	changes: many(kbArticleChange),
	tags: many(kbArticleTag),
	feedback: many(kbArticleFeedback),
}));

export const kbArticleDraftRelations = relations(kbArticleDraft, ({ one }) => ({
	article: one(kbArticle, { fields: [kbArticleDraft.articleId], references: [kbArticle.id] }),
	updatedBy: one(user, { fields: [kbArticleDraft.updatedBy], references: [user.id] }),
}));

export const kbArticleVersionRelations = relations(kbArticleVersion, ({ one }) => ({
	article: one(kbArticle, { fields: [kbArticleVersion.articleId], references: [kbArticle.id] }),
	publishedBy: one(user, { fields: [kbArticleVersion.publishedBy], references: [user.id] }),
}));

export const kbArticleChangeRelations = relations(kbArticleChange, ({ one }) => ({
	article: one(kbArticle, { fields: [kbArticleChange.articleId], references: [kbArticle.id] }),
	actor: one(user, { fields: [kbArticleChange.actorId], references: [user.id] }),
}));

export const kbTagRelations = relations(kbTag, ({ one, many }) => ({
	organization: one(organization, { fields: [kbTag.organizationId], references: [organization.id] }),
	articles: many(kbArticleTag),
}));

export const kbArticleTagRelations = relations(kbArticleTag, ({ one }) => ({
	article: one(kbArticle, { fields: [kbArticleTag.articleId], references: [kbArticle.id] }),
	tag: one(kbTag, { fields: [kbArticleTag.tagId], references: [kbTag.id] }),
}));

export const kbArticleFeedbackRelations = relations(kbArticleFeedback, ({ one }) => ({
	article: one(kbArticle, { fields: [kbArticleFeedback.articleId], references: [kbArticle.id] }),
	user: one(user, { fields: [kbArticleFeedback.userId], references: [user.id] }),
}));

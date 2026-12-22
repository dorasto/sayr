CREATE TYPE "public"."kb_article_change_field" AS ENUM('visibility', 'tags', 'collection', 'title', 'slug');--> statement-breakpoint
CREATE TYPE "public"."kb_slug_kind" AS ENUM('collection', 'article');--> statement-breakpoint
CREATE TYPE "public"."kb_vote_direction" AS ENUM('up', 'down');--> statement-breakpoint
CREATE TABLE "kb_article" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" text NOT NULL,
	"title" varchar(300) NOT NULL,
	"slug" text NOT NULL,
	"visible" "visible" DEFAULT 'private' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"author_id" text,
	"published_content" jsonb,
	"published_at" timestamp,
	"published_by" text,
	"published_version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp,
	"updated_at" timestamp,
	CONSTRAINT "kb_article_org_slug_unique" UNIQUE("organization_id","slug"),
	CONSTRAINT "chk_kb_article_published" CHECK (("kb_article"."published_content" is null) = ("kb_article"."published_at" is null))
);
--> statement-breakpoint
CREATE TABLE "kb_article_change" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"article_id" text NOT NULL,
	"actor_id" text,
	"field" "kb_article_change_field" NOT NULL,
	"from_value" jsonb,
	"to_value" jsonb,
	"created_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "kb_article_draft" (
	"article_id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"content" jsonb,
	"revision" integer DEFAULT 0 NOT NULL,
	"updated_by" text,
	"updated_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "kb_article_feedback" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"article_id" text NOT NULL,
	"direction" "kb_vote_direction" NOT NULL,
	"message" text,
	"user_id" text,
	"anon_hash" text,
	"created_at" timestamp,
	"updated_at" timestamp,
	CONSTRAINT "kb_article_feedback_user_unique" UNIQUE("article_id","user_id"),
	CONSTRAINT "kb_article_feedback_anon_unique" UNIQUE("article_id","anon_hash")
);
--> statement-breakpoint
CREATE TABLE "kb_article_tag" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"article_id" text NOT NULL,
	"tag_id" text NOT NULL,
	CONSTRAINT "kb_article_tag_unique" UNIQUE("article_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "kb_article_version" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"article_id" text NOT NULL,
	"version" integer NOT NULL,
	"title" varchar(300) NOT NULL,
	"content" jsonb NOT NULL,
	"published_by" text,
	"published_at" timestamp,
	CONSTRAINT "kb_article_version_unique" UNIQUE("article_id","version")
);
--> statement-breakpoint
CREATE TABLE "kb_collection" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"name" varchar(200) NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"visible" "visible" DEFAULT 'private' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" text,
	"created_at" timestamp,
	"updated_at" timestamp,
	CONSTRAINT "kb_collection_org_slug_unique" UNIQUE("organization_id","slug")
);
--> statement-breakpoint
CREATE TABLE "kb_slug_redirect" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"kind" "kb_slug_kind" NOT NULL,
	"from_slug" text NOT NULL,
	"collection_id" text,
	"article_id" text,
	"created_at" timestamp,
	CONSTRAINT "kb_slug_redirect_unique" UNIQUE("organization_id","kind","from_slug"),
	CONSTRAINT "chk_kb_slug_redirect_target" CHECK (("kb_slug_redirect"."kind" = 'collection') = ("kb_slug_redirect"."collection_id" is not null) and ("kb_slug_redirect"."kind" = 'article') = ("kb_slug_redirect"."article_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "kb_tag" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"name" varchar(100) NOT NULL,
	"color" varchar DEFAULT '#cccccc',
	"created_at" timestamp,
	CONSTRAINT "kb_tag_org_name_unique" UNIQUE("organization_id","name")
);
--> statement-breakpoint
ALTER TABLE "kb_article" ADD CONSTRAINT "kb_article_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_article" ADD CONSTRAINT "kb_article_collection_id_kb_collection_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."kb_collection"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_article" ADD CONSTRAINT "kb_article_author_id_user_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_article" ADD CONSTRAINT "kb_article_published_by_user_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_article_change" ADD CONSTRAINT "kb_article_change_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_article_change" ADD CONSTRAINT "kb_article_change_article_id_kb_article_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."kb_article"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_article_change" ADD CONSTRAINT "kb_article_change_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_article_draft" ADD CONSTRAINT "kb_article_draft_article_id_kb_article_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."kb_article"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_article_draft" ADD CONSTRAINT "kb_article_draft_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_article_draft" ADD CONSTRAINT "kb_article_draft_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_article_feedback" ADD CONSTRAINT "kb_article_feedback_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_article_feedback" ADD CONSTRAINT "kb_article_feedback_article_id_kb_article_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."kb_article"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_article_feedback" ADD CONSTRAINT "kb_article_feedback_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_article_tag" ADD CONSTRAINT "kb_article_tag_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_article_tag" ADD CONSTRAINT "kb_article_tag_article_id_kb_article_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."kb_article"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_article_tag" ADD CONSTRAINT "kb_article_tag_tag_id_kb_tag_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."kb_tag"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_article_version" ADD CONSTRAINT "kb_article_version_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_article_version" ADD CONSTRAINT "kb_article_version_article_id_kb_article_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."kb_article"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_article_version" ADD CONSTRAINT "kb_article_version_published_by_user_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_collection" ADD CONSTRAINT "kb_collection_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_collection" ADD CONSTRAINT "kb_collection_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_slug_redirect" ADD CONSTRAINT "kb_slug_redirect_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_slug_redirect" ADD CONSTRAINT "kb_slug_redirect_collection_id_kb_collection_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."kb_collection"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_slug_redirect" ADD CONSTRAINT "kb_slug_redirect_article_id_kb_article_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."kb_article"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_tag" ADD CONSTRAINT "kb_tag_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_kb_article_collection_position" ON "kb_article" USING btree ("collection_id","position");--> statement-breakpoint
CREATE INDEX "idx_kb_article_org_published" ON "kb_article" USING btree ("organization_id","published_at");--> statement-breakpoint
CREATE INDEX "idx_kb_article_author" ON "kb_article" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "idx_kb_article_change_article" ON "kb_article_change" USING btree ("article_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_kb_article_feedback_article" ON "kb_article_feedback" USING btree ("article_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_kb_article_tag_tag" ON "kb_article_tag" USING btree ("tag_id");--> statement-breakpoint
CREATE INDEX "idx_kb_collection_org_position" ON "kb_collection" USING btree ("organization_id","position");
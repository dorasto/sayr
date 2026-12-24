-- Knowledge base search (SAY-127). Title typo matching uses pg_trgm's word_similarity; the extension is already
-- enabled by 20260501150000_add_user_search_indexes.
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
ALTER TABLE "kb_article" ADD COLUMN "search_vector" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('english', coalesce("title", '')), 'A') || setweight(to_tsvector('english', coalesce(jsonb_path_query_array("published_content", 'strict $.**.text'), '[]'::jsonb)), 'B')) STORED;--> statement-breakpoint
ALTER TABLE "kb_article_draft" ADD COLUMN "search_vector" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('english', coalesce("title", '')), 'A') || setweight(to_tsvector('english', coalesce(jsonb_path_query_array("content", 'strict $.**.text'), '[]'::jsonb)), 'B')) STORED;--> statement-breakpoint
CREATE INDEX "idx_kb_article_search" ON "kb_article" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "idx_kb_article_draft_search" ON "kb_article_draft" USING gin ("search_vector");
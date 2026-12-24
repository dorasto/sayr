import { type schema, toPublicRelease } from "@repo/database";
import { buildExcerpt, sanitizeDocJSON } from "@repo/util";
import { prosekitJSONToHTML } from "@/prosekit/html";
import { prosekitJSONToMarkdown } from "@/prosekit/markdown";
import { publicPortalUrl } from "../../../../lib/portalUrl";

/**
 * Serializers for the unauthenticated `/v1/organization/*` endpoints. Every value here is sent to anonymous
 * callers, so each one only includes public data.
 */

/** The task fields a public task payload is built from, with its relations already loaded. */
export type PublicTaskSource = Pick<
	schema.taskType,
	| "id"
	| "organizationId"
	| "shortId"
	| "visible"
	| "createdAt"
	| "updatedAt"
	| "title"
	| "description"
	| "status"
	| "priority"
	| "releaseId"
	| "voteCount"
	| "parentId"
> & {
	createdBy: schema.UserSummary | null;
	category: schema.categoryType | null;
	labels: schema.labelType[];
	parent: Partial<Pick<schema.taskType, "visible">> | null;
};

/** URL of a task's page on the org's public portal. */
export function publicTaskUrl(orgSlug: string, shortId: number | null): string {
	return publicPortalUrl(orgSlug, `/${shortId}`);
}

/** URL of a release's page on the org's public portal. */
export function publicReleaseUrl(orgSlug: string, releaseSlug: string): string {
	return publicPortalUrl(orgSlug, `/releases/${encodeURIComponent(releaseSlug)}`);
}

/** A task's `parentId`, or `null` when the parent is private: its id would reveal that it exists. */
export function publicParentId(task: Pick<PublicTaskSource, "parentId" | "parent">): string | null {
	return task.parent?.visible === "public" ? task.parentId : null;
}

/**
 * A task as `GET /organization/:org/tasks/:shortId` returns it. Only public labels are included. The description
 * is also rendered to HTML and Markdown (both `null` when the task has no description).
 */
export function toPublicApiTask(task: PublicTaskSource, orgSlug: string) {
	return {
		id: task.id,
		organizationId: task.organizationId,
		shortId: task.shortId,
		visible: task.visible,
		createdAt: task.createdAt?.toISOString(),
		updatedAt: task.updatedAt?.toISOString(),
		title: task.title,
		description: task.description,
		status: task.status,
		priority: task.priority,
		createdBy: task.createdBy,
		category: task.category,
		labels: task.labels.filter((label) => label.visible === "public"),
		releaseId: task.releaseId,
		voteCount: task.voteCount,
		parentId: publicParentId(task),
		descriptionHtml: task.description && prosekitJSONToHTML(task.description),
		descriptionMarkdown: task.description && prosekitJSONToMarkdown(task.description),
		url: publicTaskUrl(orgSlug, task.shortId),
	};
}

/**
 * A release as the public release endpoints return it: the release row (linked pull requests, when loaded, without
 * their `body`), its description rendered to HTML and Markdown (`""` when unset), its public labels (pass all of
 * them: private ones are dropped here) and its public portal URL.
 */
export function toPublicApiRelease<
	T extends Pick<schema.releaseType, "slug" | "description"> & { githubPullRequests?: schema.githubPullRequestType[] },
>(release: T, orgSlug: string, labels: schema.labelType[]) {
	return {
		...toPublicRelease(release),
		labels: labels.filter((label) => label.visible === "public"),
		descriptionHtml: release.description ? prosekitJSONToHTML(release.description) : "",
		descriptionMarkdown: release.description ? prosekitJSONToMarkdown(release.description) : "",
		url: publicReleaseUrl(orgSlug, release.slug),
	};
}

// ─── Knowledge base (SAY-129) ────────────────────────────────────────────────

/** URL of a knowledge base collection's page on the org's public portal. */
export function publicKbCollectionUrl(orgSlug: string, collectionSlug: string): string {
	return publicPortalUrl(orgSlug, `/kb/${encodeURIComponent(collectionSlug)}`);
}

/** URL of a knowledge base article's page on the org's public portal. */
export function publicKbArticleUrl(orgSlug: string, collectionSlug: string, articleSlug: string): string {
	return publicPortalUrl(orgSlug, `/kb/${encodeURIComponent(collectionSlug)}/${encodeURIComponent(articleSlug)}`);
}

/** The fields a public article payload is built from. Only published, public data. */
export interface PublicKbArticleSource {
	id: string;
	title: string;
	slug: string;
	publishedContent: schema.NodeJSON | null;
	publishedAt: Date | null;
	publishedVersion: number;
	collection: { id: string; name: string; slug: string };
}

export type PublicKbTag = { id: string; name: string; color: string | null };

/** A public collection for the API (picks fields; never spread a row). */
export function toPublicApiKbCollection(
	collection: { id: string; name: string; slug: string; description: string | null; articleCount: number },
	orgSlug: string
) {
	return {
		id: collection.id,
		name: collection.name,
		slug: collection.slug,
		description: collection.description,
		articleCount: collection.articleCount,
		url: publicKbCollectionUrl(orgSlug, collection.slug),
	};
}

/** A public tag with its public article count, for the API. */
export function toPublicApiKbTagWithCount(tag: PublicKbTag & { articleCount: number }) {
	return { id: tag.id, name: tag.name, color: tag.color, articleCount: tag.articleCount };
}

/** An article in a list: no content, a plain-text excerpt instead. */
export function toPublicApiKbArticleSummary(article: PublicKbArticleSource, orgSlug: string, tags: PublicKbTag[]) {
	return {
		id: article.id,
		title: article.title,
		slug: article.slug,
		excerpt: buildExcerpt(article.publishedContent, 160),
		// Picked field by field: callers may pass a full collection row, whose other fields aren't public.
		collection: { id: article.collection.id, name: article.collection.name, slug: article.collection.slug },
		tags,
		version: article.publishedVersion,
		publishedAt: article.publishedAt?.toISOString() ?? null,
		url: publicKbArticleUrl(orgSlug, article.collection.slug, article.slug),
	};
}

/**
 * A full article: the published content as ProseKit JSON, HTML and Markdown. The content is passed through
 * `sanitizeDocJSON` first, so links and media with script-capable URLs never reach a site that embeds the HTML.
 */
export function toPublicApiKbArticle(article: PublicKbArticleSource, orgSlug: string, tags: PublicKbTag[]) {
	const content = article.publishedContent ? sanitizeDocJSON(article.publishedContent) : null;
	return {
		...toPublicApiKbArticleSummary(article, orgSlug, tags),
		content,
		contentHtml: content ? prosekitJSONToHTML(content) : "",
		contentMarkdown: content ? prosekitJSONToMarkdown(content) : "",
	};
}

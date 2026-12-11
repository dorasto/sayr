import { type schema, toPublicRelease } from "@repo/database";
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

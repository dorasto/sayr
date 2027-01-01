import { beforeAll, describe, expect, it } from "bun:test";
import type { schema } from "@repo/database";
import { type PublicTaskSource, toPublicApiKbArticle, toPublicApiRelease, toPublicApiTask } from "./serialize";

beforeAll(() => {
	process.env.APP_ENV = "production";
	process.env.VITE_ROOT_DOMAIN = "sayr.io";
});

const createdAt = new Date("2026-01-02T03:04:05.000Z");

const label = (name: string, visible: "public" | "private"): schema.labelType => ({
	id: `label-${name}`,
	organizationId: "org-1",
	name,
	color: "#ff0000",
	visible,
	createdAt,
});

const task: PublicTaskSource = {
	id: "task-1",
	organizationId: "org-1",
	shortId: 42,
	visible: "public",
	createdAt,
	updatedAt: createdAt,
	title: "Ship it",
	description: null,
	status: "done",
	priority: "high",
	releaseId: "release-1",
	voteCount: 3,
	parentId: null,
	parent: null,
	createdBy: { id: "user-1", name: "Tom", displayName: null, image: null },
	category: { id: "cat-1", organizationId: "org-1", name: "Feature", color: null, icon: "IconStar", createdAt },
	labels: [label("bug", "public"), label("secret", "private")],
};

describe("toPublicApiTask", () => {
	it("only includes public labels", () => {
		expect(toPublicApiTask(task, "doras").labels.map((l) => l.name)).toEqual(["bug"]);
	});

	it("hides a private parent's id", () => {
		const child = { ...task, parentId: "parent-1" };
		expect(toPublicApiTask({ ...child, parent: { visible: "private" } }, "doras").parentId).toBeNull();
		expect(toPublicApiTask({ ...child, parent: { visible: "public" } }, "doras").parentId).toBe("parent-1");
	});

	it("links the task's portal page and keeps the category object", () => {
		const out = toPublicApiTask(task, "doras");
		expect(out.url).toBe("https://doras.sayr.io/42");
		expect(out.category?.name).toBe("Feature");
		expect(out.createdAt).toBe("2026-01-02T03:04:05.000Z");
	});

	it("leaves rendered descriptions null without a description", () => {
		const out = toPublicApiTask(task, "doras");
		expect(out.descriptionHtml).toBeNull();
		expect(out.descriptionMarkdown).toBeNull();
	});
});

describe("toPublicApiRelease", () => {
	const release: schema.releaseType & { githubPullRequests: schema.githubPullRequestType[] } = {
		id: "release-1",
		organizationId: "org-1",
		name: "v3 rewrite",
		slug: "v3 beta",
		description: {
			type: "doc",
			content: [
				{
					type: "list",
					attrs: { kind: "bullet", order: null, checked: false, collapsed: false },
					content: [{ type: "paragraph", content: [{ type: "text", text: "Faster" }] }],
				},
			],
		},
		status: "planned",
		targetDate: null,
		releasedAt: null,
		color: null,
		icon: null,
		leadId: null,
		createdBy: "user-1",
		createdAt,
		updatedAt: createdAt,
		githubPullRequests: [
			{
				id: "pr-1",
				repositoryId: "repo-1",
				organizationId: "org-1",
				taskId: null,
				releaseId: "release-1",
				prNumber: 7,
				prUrl: "https://github.com/acme/private/pull/7",
				title: "Rewrite",
				body: "internal notes",
				headSha: "abc",
				baseBranch: "main",
				headBranch: "rewrite",
				state: "open",
				merged: false,
				mergeCommitSha: null,
				createdAt,
				updatedAt: createdAt,
			},
		],
	};

	it("blanks linked pull request bodies", () => {
		expect(toPublicApiRelease(release, "doras", []).githubPullRequests[0]?.body).toBeNull();
	});

	it("only includes public labels", () => {
		const labels = [label("backend", "public"), label("secret", "private")];
		expect(toPublicApiRelease(release, "doras", labels).labels.map((l) => l.name)).toEqual(["backend"]);
	});

	it("links the release's portal page with an encoded slug", () => {
		expect(toPublicApiRelease(release, "doras", []).url).toBe("https://doras.sayr.io/releases/v3%20beta");
	});

	it("renders the description to HTML and Markdown", () => {
		const out = toPublicApiRelease(release, "doras", []);
		expect(out.descriptionHtml).toBe("<ul><li><p>Faster</p></li></ul>");
		expect(out.descriptionMarkdown).toBe("- Faster");
	});

	it("renders an unset description as empty strings", () => {
		const out = toPublicApiRelease({ ...release, description: null }, "doras", []);
		expect(out.descriptionHtml).toBe("");
		expect(out.descriptionMarkdown).toBe("");
	});
});

describe("toPublicApiKbArticle", () => {
	const article = {
		id: "article-1",
		title: "Getting started",
		slug: "getting-started",
		publishedContent: {
			type: "doc",
			content: [
				{
					type: "paragraph",
					content: [
						{ type: "text", text: "Click ", marks: [] },
						{ type: "text", text: "here", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }] },
						{ type: "text", text: " or ", marks: [] },
						{ type: "text", text: "docs", marks: [{ type: "link", attrs: { href: "https://sayr.io/docs" } }] },
					],
				},
			],
		},
		publishedAt: createdAt,
		publishedVersion: 3,
		// A full collection row, as `getPublicKbArticleBySlug` returns it.
		collection: { id: "col-1", name: "Guides", slug: "guides", createdBy: "user-1", visible: "public" },
	};

	it("only includes the collection's public fields", () => {
		const out = toPublicApiKbArticle(article, "acme", []);
		expect(out.collection).toEqual({ id: "col-1", name: "Guides", slug: "guides" });
		expect(out.url).toBe("https://acme.sayr.io/kb/guides/getting-started");
	});

	it("drops script-capable links from the content, HTML and Markdown", () => {
		const out = toPublicApiKbArticle(article, "acme", []);
		expect(out.contentHtml).not.toContain("javascript:");
		expect(out.contentMarkdown).not.toContain("javascript:");
		expect(JSON.stringify(out.content)).not.toContain("javascript:");
		expect(out.contentHtml).toContain('href="https://sayr.io/docs"');
		expect(out.contentHtml).toContain("here");
	});
});

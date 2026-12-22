import { Timeline } from "@repo/ui/components/tomui/timeline";
import { IconCursorText, IconFilePlus, IconFolder, IconLink, IconLock, IconRocket, IconTag } from "@tabler/icons-react";
import type { ReactNode } from "react";
import { getVisibilityOptions } from "@/components/tasks/actions";
import { useArticleView, useKbArticleHistory } from "./article-view";
import { KbActivityItem, type KbActor, KbActorLabel } from "./kb-activity-item";
import { useKnowledgeBaseContext } from "./knowledge-base-context";

type HistoryEntry = {
	id: string;
	createdAt: Date | string | null;
	icon: React.ComponentType<{ size?: number }>;
	text: ReactNode;
	/** Version rows open that version in the main area. */
	onClick?: () => void;
	selected?: boolean;
};

const asString = (value: unknown) => (typeof value === "string" ? value : "");
const asIds = (value: unknown) =>
	Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];

/**
 * The History tab (SAY-124): one timeline, newest first, like the task timeline. Published versions open in the main
 * area (what changed from the version before, and Restore); detail changes (title, slug, visibility, collection,
 * tags) are quieter lines between them.
 */
export function ArticleHistoryPanel({ articleId }: { articleId: string }) {
	const { organization, items, collections, tags } = useKnowledgeBaseContext();
	const { view, setView } = useArticleView();
	const article = items.find((item) => item.id === articleId) ?? null;
	const changeKey = article
		? `${article.updatedAt}-${article.publishedVersion}-${article.tags.map((t) => t.id).join()}`
		: "";
	const history = useKbArticleHistory(organization.id, articleId, changeKey);
	if (!article) return null;

	const actorOf = (id: string | null | undefined): KbActor | null =>
		organization.members.find((member) => member.user?.id === id)?.user ?? null;
	const tagName = (id: string) => tags.find((tag) => tag.id === id)?.name ?? "a deleted tag";
	const collectionName = (id: string) => collections.find((c) => c.id === id)?.name ?? "a deleted collection";

	const entries: HistoryEntry[] = [];
	for (const version of history.data?.versions ?? []) {
		const isLive = !!article.publishedAt && version.version === article.publishedVersion;
		entries.push({
			id: `version-${version.version}`,
			createdAt: version.publishedAt,
			icon: IconRocket,
			selected: view.kind === "version" && view.version === version.version,
			onClick: () => setView({ kind: "version", version: version.version }),
			text: (
				<>
					<span className="text-foreground">Version {version.version}</span> published by{" "}
					<KbActorLabel actor={actorOf(version.publishedBy)} />
					{isLive && <span className="text-foreground"> · Live</span>}
				</>
			),
		});
	}
	for (const change of history.data?.changes ?? []) {
		const actor = <KbActorLabel actor={actorOf(change.actorId)} />;
		const base = { id: change.id, createdAt: change.createdAt };
		if (change.field === "title") {
			const title = asString(change.toValue);
			entries.push({
				...base,
				icon: IconCursorText,
				text: title ? (
					<>
						{actor} renamed it to <span className="text-foreground">{title}</span>
					</>
				) : (
					<>{actor} cleared the title</>
				),
			});
		} else if (change.field === "slug") {
			entries.push({
				...base,
				icon: IconLink,
				text: (
					<>
						{actor} changed the slug to{" "}
						<span className="font-mono text-foreground">{asString(change.toValue)}</span>
					</>
				),
			});
		} else if (change.field === "visibility") {
			const option = getVisibilityOptions().find((o) => o.id === change.toValue);
			entries.push({
				...base,
				icon: IconLock,
				text: (
					<>
						{actor} made it <span className="text-foreground">{option?.label.toLowerCase() ?? "private"}</span>
					</>
				),
			});
		} else if (change.field === "collection") {
			entries.push({
				...base,
				icon: IconFolder,
				text: (
					<>
						{actor} moved it to{" "}
						<span className="text-foreground">{collectionName(asString(change.toValue))}</span>
					</>
				),
			});
		} else if (change.field === "tags") {
			const before = asIds(change.fromValue);
			const after = asIds(change.toValue);
			const added = after.filter((id) => !before.includes(id)).map(tagName);
			const removed = before.filter((id) => !after.includes(id)).map(tagName);
			const parts = [
				added.length ? `added ${added.join(", ")}` : "",
				removed.length ? `removed ${removed.join(", ")}` : "",
			].filter(Boolean);
			entries.push({
				...base,
				icon: IconTag,
				text: (
					<>
						{actor} {parts.join(" and ") || "changed the tags"}
					</>
				),
			});
		}
	}
	entries.sort((a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime());
	entries.push({
		id: "created",
		createdAt: article.createdAt,
		icon: IconFilePlus,
		text: (
			<>
				<KbActorLabel actor={article.author} /> created the article
			</>
		),
	});

	if (history.isLoading) return <div className="h-24 animate-pulse rounded-lg bg-muted/40" />;
	if (history.isError) return <p className="p-1 text-xs text-muted-foreground">Couldn't load the history.</p>;

	return (
		<Timeline className="pt-1">
			{entries.map((entry, index) => (
				<KbActivityItem
					key={entry.id}
					icon={entry.icon}
					createdAt={entry.createdAt}
					showSeparator={index < entries.length - 1}
					onClick={entry.onClick}
					selected={entry.selected}
				>
					{entry.text}
				</KbActivityItem>
			))}
		</Timeline>
	);
}

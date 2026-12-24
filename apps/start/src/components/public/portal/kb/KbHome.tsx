import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { Page } from "@/components/generic/page";
import { BoardPageBar } from "@/components/public/portal/board/BoardPageBar";
import { filterArticlesByTag, getRecentlyUpdated } from "@/lib/portal/kb";
import type { PublicKbCollection, PublicKbTag } from "@/lib/serverFunctions/publicKnowledgeBase";
import { KbArticleRow } from "./KbArticleRow";
import { KbBackLinkLabel, kbBackLinkClass } from "./KbBackLink";
import { KbCollectionCard } from "./KbCollectionCard";
import { KbHomeRail } from "./KbHomeRail";
import { KbPageHeader } from "./KbPageHeader";
import { KB_PANEL_ID } from "./kb-panel";
import { useKbPanel } from "./use-kb-panel";

/** How many articles "Recently updated" lists. */
const RECENT_COUNT = 5;

interface KbHomeProps {
	orgSlug: string;
	orgName: string;
	collections: ReadonlyArray<PublicKbCollection>;
	tags: ReadonlyArray<PublicKbTag>;
	/** `?tag=`: list the articles with this tag instead of the collections. */
	tagId?: string;
}

/**
 * The public knowledge base home (`/kb`): a card per collection with its first articles, or with `?tag=` a flat list of
 * that tag's articles. The panel holds recently updated articles, the tags, and a pointer to Feedback.
 */
export function KbHome({ orgSlug, orgName, collections, tags, tagId }: KbHomeProps) {
	const articles = useMemo(
		() => collections.flatMap((c) => c.articles.map((a) => ({ ...a, collectionSlug: c.slug }))),
		[collections]
	);
	const activeTag = tags.find((t) => t.id === tagId) ?? null;
	const tagged = useMemo(() => (activeTag ? filterArticlesByTag(articles, activeTag.id) : []), [articles, activeTag]);

	const rail = useMemo(
		() => (
			<KbHomeRail
				orgSlug={orgSlug}
				recent={getRecentlyUpdated(articles, RECENT_COUNT)}
				tags={tags}
				activeTagId={activeTag?.id}
			/>
		),
		[orgSlug, articles, tags, activeTag?.id]
	);
	const panels = useKbPanel(rail);

	return (
		<Page panels={panels}>
			<BoardPageBar panelId={KB_PANEL_ID}>
				{activeTag && (
					<Link to="/orgs/$orgSlug/kb" params={{ orgSlug }} className={kbBackLinkClass}>
						<KbBackLinkLabel>Knowledge base</KbBackLinkLabel>
					</Link>
				)}
			</BoardPageBar>
			<div className="w-full min-w-0 px-4 pb-16">
				{activeTag ? (
					<>
						<KbPageHeader
							title={activeTag.name}
							description={`${tagged.length} ${tagged.length === 1 ? "article" : "articles"} tagged ${activeTag.name}`}
						/>
						<div className="flex flex-col gap-0.5">
							{tagged.map((article) => (
								<KbArticleRow
									key={article.id}
									orgSlug={orgSlug}
									collectionSlug={article.collectionSlug}
									article={article}
								/>
							))}
						</div>
					</>
				) : (
					<>
						<KbPageHeader title="Knowledge base" description={`Guides and answers from ${orgName}.`} />
						<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
							{collections.map((collection) => (
								<KbCollectionCard key={collection.id} orgSlug={orgSlug} collection={collection} />
							))}
						</div>
					</>
				)}
			</div>
		</Page>
	);
}

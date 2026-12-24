import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { Page } from "@/components/generic/page";
import { BoardPageBar } from "@/components/public/portal/board/BoardPageBar";
import type { PublicKbCollection, PublicKbTag } from "@/lib/serverFunctions/publicKnowledgeBase";
import { KbArticleRow } from "./KbArticleRow";
import { KbBackLinkLabel, kbBackLinkClass } from "./KbBackLink";
import { KbCollectionRail } from "./KbCollectionRail";
import { KbPageHeader } from "./KbPageHeader";
import { KB_PANEL_ID } from "./kb-panel";
import { useKbPanel } from "./use-kb-panel";

interface KbCollectionViewProps {
	orgSlug: string;
	collection: PublicKbCollection;
	collections: ReadonlyArray<PublicKbCollection>;
	tags: ReadonlyArray<PublicKbTag>;
}

/** A public collection (`/kb/{collection}`): its articles in order. The panel lists every collection and its tags. */
export function KbCollectionView({ orgSlug, collection, collections, tags }: KbCollectionViewProps) {
	const collectionTags = useMemo(() => {
		const used = new Set(collection.articles.flatMap((a) => a.tags.map((t) => t.id)));
		return tags.filter((t) => used.has(t.id));
	}, [collection, tags]);

	const rail = useMemo(
		() => (
			<KbCollectionRail
				orgSlug={orgSlug}
				collections={collections}
				currentId={collection.id}
				tags={collectionTags}
			/>
		),
		[orgSlug, collections, collection.id, collectionTags]
	);
	const panels = useKbPanel(rail);

	return (
		<Page panels={panels}>
			<BoardPageBar panelId={KB_PANEL_ID}>
				<Link to="/orgs/$orgSlug/kb" params={{ orgSlug }} className={kbBackLinkClass}>
					<KbBackLinkLabel>Knowledge base</KbBackLinkLabel>
				</Link>
			</BoardPageBar>
			<div className="w-full min-w-0 px-4 pb-16">
				<KbPageHeader title={collection.name} description={collection.description} />
				<div className="flex flex-col gap-0.5">
					{collection.articles.map((article) => (
						<KbArticleRow key={article.id} orgSlug={orgSlug} collectionSlug={collection.slug} article={article} />
					))}
				</div>
			</div>
		</Page>
	);
}

import { IconFolder } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import type { PublicKbCollection, PublicKbTag } from "@/lib/serverFunctions/publicKnowledgeBase";
import { KbFeedbackTile } from "./KbFeedbackTile";
import { KbRailSection } from "./KbRailSection";
import { KbTagsTile } from "./KbTagsTile";
import { kbRailLinkClass } from "./kb-rail-link";

interface KbCollectionRailProps {
	orgSlug: string;
	collections: ReadonlyArray<PublicKbCollection>;
	currentId: string;
	/** Tags used in the current collection. */
	tags: ReadonlyArray<PublicKbTag>;
}

/** A collection page's panel: every collection (to switch between them), the collection's tags, and Feedback. */
export function KbCollectionRail({ orgSlug, collections, currentId, tags }: KbCollectionRailProps) {
	return (
		<div className="flex flex-col gap-3">
			<KbRailSection icon={<IconFolder />} title="Collections">
				<nav aria-label="Collections" className="flex flex-col">
					{collections.map((collection) => (
						<Link
							key={collection.id}
							to="/orgs/$orgSlug/kb/$collectionSlug"
							params={{ orgSlug, collectionSlug: collection.slug }}
							aria-current={collection.id === currentId ? "page" : undefined}
							className={kbRailLinkClass(collection.id === currentId)}
						>
							<span className="min-w-0 flex-1 truncate">{collection.name}</span>
							<span className="shrink-0 text-muted-foreground text-xs">{collection.articles.length}</span>
						</Link>
					))}
				</nav>
			</KbRailSection>
			<KbTagsTile orgSlug={orgSlug} tags={tags} />
			<KbFeedbackTile orgSlug={orgSlug} />
		</div>
	);
}

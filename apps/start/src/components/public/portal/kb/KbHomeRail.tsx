import { formatDateCompact } from "@repo/util";
import { IconClock } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import type { PublicKbArticleSummary, PublicKbTag } from "@/lib/serverFunctions/publicKnowledgeBase";
import { KbFeedbackTile } from "./KbFeedbackTile";
import { KbRailSection } from "./KbRailSection";
import { KbTagsTile } from "./KbTagsTile";
import { kbRailLinkClass } from "./kb-rail-link";

interface KbHomeRailProps {
	orgSlug: string;
	recent: ReadonlyArray<PublicKbArticleSummary & { collectionSlug: string }>;
	tags: ReadonlyArray<PublicKbTag>;
	activeTagId?: string;
}

/** The knowledge base home's panel: recently updated articles, tags, and a pointer to the Feedback board. */
export function KbHomeRail({ orgSlug, recent, tags, activeTagId }: KbHomeRailProps) {
	return (
		<div className="flex flex-col gap-3">
			<KbRailSection icon={<IconClock />} title="Recently updated">
				<div className="flex flex-col">
					{recent.map((article) => (
						<Link
							key={article.id}
							to="/orgs/$orgSlug/kb/$collectionSlug/$articleSlug"
							params={{ orgSlug, collectionSlug: article.collectionSlug, articleSlug: article.slug }}
							className={kbRailLinkClass()}
						>
							<span className="min-w-0 flex-1 truncate">{article.title}</span>
							<span className="shrink-0 text-muted-foreground text-xs">
								{formatDateCompact(article.updatedAt)}
							</span>
						</Link>
					))}
				</div>
			</KbRailSection>
			<KbTagsTile orgSlug={orgSlug} tags={tags} activeTagId={activeTagId} />
			<KbFeedbackTile orgSlug={orgSlug} />
		</div>
	);
}

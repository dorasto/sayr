import { IconFileText, IconList } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import type { KbHeading } from "@/lib/portal/kb";
import type { PublicKbArticleSummary } from "@/lib/serverFunctions/publicKnowledgeBase";
import { KbRailSection } from "./KbRailSection";
import { KbToc } from "./KbToc";
import { kbRailLinkClass } from "./kb-rail-link";

interface KbArticleRailProps {
	orgSlug: string;
	collection: { name: string; slug: string };
	articleId: string;
	headings: ReadonlyArray<KbHeading>;
	activeHeadingId: string | null;
	siblings: ReadonlyArray<PublicKbArticleSummary>;
}

/** An article page's panel: "On this page" (when it has headings) and the collection's other articles. */
export function KbArticleRail({
	orgSlug,
	collection,
	articleId,
	headings,
	activeHeadingId,
	siblings,
}: KbArticleRailProps) {
	return (
		<div className="flex flex-col gap-3">
			{headings.length > 0 && (
				<KbRailSection icon={<IconList />} title="On this page">
					<nav aria-label="On this page" className="px-1.5 pb-1.5">
						<KbToc headings={headings} activeId={activeHeadingId} />
					</nav>
				</KbRailSection>
			)}
			{siblings.length > 1 && (
				<KbRailSection icon={<IconFileText />} title={`More in ${collection.name}`}>
					<nav aria-label={`Articles in ${collection.name}`} className="flex flex-col">
						{siblings.map((article) => (
							<Link
								key={article.id}
								to="/orgs/$orgSlug/kb/$collectionSlug/$articleSlug"
								params={{ orgSlug, collectionSlug: collection.slug, articleSlug: article.slug }}
								aria-current={article.id === articleId ? "page" : undefined}
								className={kbRailLinkClass(article.id === articleId)}
							>
								<span className="min-w-0 flex-1 truncate">{article.title}</span>
							</Link>
						))}
					</nav>
				</KbRailSection>
			)}
		</div>
	);
}

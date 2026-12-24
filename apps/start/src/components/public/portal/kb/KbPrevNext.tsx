import { cn } from "@repo/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import type { PublicKbArticleSummary } from "@/lib/serverFunctions/publicKnowledgeBase";

interface KbPrevNextProps {
	orgSlug: string;
	collectionSlug: string;
	previous: PublicKbArticleSummary | null;
	next: PublicKbArticleSummary | null;
}

const CARD =
	"flex min-w-0 flex-1 flex-col gap-0.5 rounded-xl bg-card px-3 py-2.5 outline-none transition-colors hover:bg-secondary focus-visible:bg-secondary focus-visible:ring-2 focus-visible:ring-ring";

/** Previous and next articles in the collection's order, at the foot of an article. */
export function KbPrevNext({ orgSlug, collectionSlug, previous, next }: KbPrevNextProps) {
	if (!previous && !next) return null;
	return (
		<nav aria-label="More articles" className="mt-10 flex gap-3">
			{previous ? (
				<Link
					to="/orgs/$orgSlug/kb/$collectionSlug/$articleSlug"
					params={{ orgSlug, collectionSlug, articleSlug: previous.slug }}
					rel="prev"
					className={CARD}
				>
					<span className="text-muted-foreground text-xs">Previous</span>
					<span className="truncate font-medium text-sm">{previous.title}</span>
				</Link>
			) : (
				<span className="flex-1" />
			)}
			{next ? (
				<Link
					to="/orgs/$orgSlug/kb/$collectionSlug/$articleSlug"
					params={{ orgSlug, collectionSlug, articleSlug: next.slug }}
					rel="next"
					className={cn(CARD, "items-end text-right")}
				>
					<span className="text-muted-foreground text-xs">Next</span>
					<span className="max-w-full truncate font-medium text-sm">{next.title}</span>
				</Link>
			) : (
				<span className="flex-1" />
			)}
		</nav>
	);
}

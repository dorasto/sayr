import { formatDateCompact } from "@repo/util";
import { IconFileText } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import type { PublicKbArticleSummary } from "@/lib/serverFunctions/publicKnowledgeBase";

interface KbArticleRowProps {
	orgSlug: string;
	collectionSlug: string;
	article: PublicKbArticleSummary;
}

/** One article in a list: title, a line of its text, and when it was last updated. The whole row links to it. */
export function KbArticleRow({ orgSlug, collectionSlug, article }: KbArticleRowProps) {
	return (
		<Link
			to="/orgs/$orgSlug/kb/$collectionSlug/$articleSlug"
			params={{ orgSlug, collectionSlug, articleSlug: article.slug }}
			className="flex items-start gap-3 rounded-lg px-2 py-2.5 outline-none transition-colors hover:bg-secondary focus-visible:bg-secondary focus-visible:ring-2 focus-visible:ring-ring"
		>
			<IconFileText aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
			<span className="flex min-w-0 flex-1 flex-col gap-0.5">
				<span className="truncate font-medium text-sm text-foreground">{article.title}</span>
				{article.excerpt && <span className="line-clamp-1 text-muted-foreground text-xs">{article.excerpt}</span>}
			</span>
			<time dateTime={article.updatedAt} className="shrink-0 text-muted-foreground text-xs">
				{formatDateCompact(article.updatedAt)}
			</time>
		</Link>
	);
}

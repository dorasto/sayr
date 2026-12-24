import { IconArrowRight, IconFileText, IconFolder } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import type { PublicKbCollection } from "@/lib/serverFunctions/publicKnowledgeBase";

/** How many of a collection's articles its card lists. */
const PREVIEW_COUNT = 3;

interface KbCollectionCardProps {
	orgSlug: string;
	collection: PublicKbCollection;
}

/** A collection on the knowledge base home: its name and description, its first few articles and a link to the rest. */
export function KbCollectionCard({ orgSlug, collection }: KbCollectionCardProps) {
	const count = collection.articles.length;
	const params = { orgSlug, collectionSlug: collection.slug };

	return (
		<section aria-label={collection.name} className="flex flex-col gap-3 rounded-xl bg-card p-4">
			<div className="flex flex-col gap-1">
				<Link
					to="/orgs/$orgSlug/kb/$collectionSlug"
					params={params}
					className="flex items-center gap-2 rounded-md outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
				>
					<IconFolder aria-hidden className="size-4 shrink-0 text-muted-foreground" />
					<span className="min-w-0 flex-1 truncate font-semibold text-foreground text-sm">{collection.name}</span>
					<span className="shrink-0 text-muted-foreground text-xs">
						{count} {count === 1 ? "article" : "articles"}
					</span>
				</Link>
				{collection.description && (
					<p className="line-clamp-2 text-muted-foreground text-xs leading-5">{collection.description}</p>
				)}
			</div>
			<ul className="flex flex-col gap-0.5">
				{collection.articles.slice(0, PREVIEW_COUNT).map((article) => (
					<li key={article.id}>
						<Link
							to="/orgs/$orgSlug/kb/$collectionSlug/$articleSlug"
							params={{ ...params, articleSlug: article.slug }}
							className="flex items-center gap-2 rounded-md px-1 py-1 text-sm outline-none transition-colors hover:bg-secondary focus-visible:bg-secondary"
						>
							<IconFileText aria-hidden className="size-4 shrink-0 text-muted-foreground" />
							<span className="truncate">{article.title}</span>
						</Link>
					</li>
				))}
			</ul>
			{count > PREVIEW_COUNT && (
				<Link
					to="/orgs/$orgSlug/kb/$collectionSlug"
					params={params}
					className="inline-flex w-fit items-center gap-1 rounded-md text-muted-foreground text-xs outline-none hover:text-foreground focus-visible:text-foreground"
				>
					View all {count}
					<IconArrowRight aria-hidden className="size-3" />
				</Link>
			)}
		</section>
	);
}

import { cn } from "@repo/ui/lib/utils";
import { formatDate } from "@repo/util";
import { IconChevronDown, IconList } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { Page } from "@/components/generic/page";
import { BoardPageBar } from "@/components/public/portal/board/BoardPageBar";
import { DESCRIPTION_PROSE } from "@/components/public/portal/post/prose";
import { OpenInAdminButton } from "@/components/public/portal/ui/OpenInAdminButton";
import { usePublicOrganizationLayout } from "@/contexts/publicContextOrg";
import { useIsOrgMember } from "@/hooks/useIsOrgMember";
import { getAdjacentArticles } from "@/lib/portal/kb";
import type { PublicKbArticleResult, PublicKbArticleSummary } from "@/lib/serverFunctions/publicKnowledgeBase";
import { KbArticleFeedback } from "./KbArticleFeedback";
import { KbArticleNoScript } from "./KbArticleNoScript";
import { KbArticleRail } from "./KbArticleRail";
import { KbBackLinkLabel, kbBackLinkClass } from "./KbBackLink";
import { KbPrevNext } from "./KbPrevNext";
import { KbTagLink } from "./KbTagLink";
import { KbToc } from "./KbToc";
import { KB_PANEL_ID } from "./kb-panel";
import { useActiveHeading } from "./use-active-heading";
import { useKbPanel } from "./use-kb-panel";

type LoadedArticle = Extract<PublicKbArticleResult, { kind: "article" }>;

interface KbArticleViewProps {
	orgSlug: string;
	article: LoadedArticle["article"];
	collection: LoadedArticle["collection"];
	siblings: ReadonlyArray<PublicKbArticleSummary>;
}

/**
 * A public article (`/kb/{collection}/{article}`), laid out like the release page: a prose column with the title,
 * updated date and tags, then previous/next in the collection. The content is server-rendered HTML (with heading
 * anchors), so it reads without JavaScript. The panel has "On this page" and the collection's other articles; below
 * 1024px, where the panel doesn't dock, "On this page" sits above the article instead.
 */
export function KbArticleView({ orgSlug, article, collection, siblings }: KbArticleViewProps) {
	const headingIds = useMemo(() => article.headings.map((h) => h.id), [article.headings]);
	const activeHeadingId = useActiveHeading(headingIds);
	const { previous, next } = getAdjacentArticles(siblings, article.id);
	const { organization } = usePublicOrganizationLayout();
	const isMember = useIsOrgMember(organization);
	const adminAction = useMemo(
		() =>
			isMember ? <OpenInAdminButton path={`/${organization.id}/kb/${collection.id}/${article.id}`} /> : undefined,
		[isMember, organization.id, collection.id, article.id]
	);

	const rail = useMemo(
		() => (
			<KbArticleRail
				orgSlug={orgSlug}
				collection={collection}
				articleId={article.id}
				headings={article.headings}
				activeHeadingId={activeHeadingId}
				siblings={siblings}
				adminAction={adminAction}
			/>
		),
		[orgSlug, collection, article.id, article.headings, activeHeadingId, siblings, adminAction]
	);
	const panels = useKbPanel(rail);

	return (
		<>
			<KbArticleNoScript title={article.title} updatedAt={article.updatedAt} html={article.html} />
			<Page panels={panels}>
				<BoardPageBar panelId={KB_PANEL_ID}>
					<Link
						to="/orgs/$orgSlug/kb/$collectionSlug"
						params={{ orgSlug, collectionSlug: collection.slug }}
						className={kbBackLinkClass}
					>
						<KbBackLinkLabel>{collection.name}</KbBackLinkLabel>
					</Link>
				</BoardPageBar>
				<article className="mx-auto w-full min-w-0 max-w-prose px-4 pb-16">
					<header className="mb-6 flex flex-col gap-2">
						<h1 className="font-semibold! text-2xl! text-foreground tracking-tight">{article.title}</h1>
						<div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-muted-foreground text-xs">
							<span>
								Updated <time dateTime={article.updatedAt}>{formatDate(article.updatedAt, "en-GB")}</time>
							</span>
							{article.tags.length > 0 && (
								<span className="flex flex-wrap gap-1.5">
									{article.tags.map((tag) => (
										<KbTagLink key={tag.id} orgSlug={orgSlug} tag={tag} />
									))}
								</span>
							)}
						</div>
					</header>

					{article.headings.length > 0 && (
						<details className="group mb-6 rounded-lg bg-card lg:hidden">
							<summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 font-medium text-sm [&::-webkit-details-marker]:hidden">
								<IconList aria-hidden className="size-4 text-muted-foreground" />
								On this page
								<IconChevronDown
									aria-hidden
									className="ml-auto size-4 text-muted-foreground transition-transform group-open:rotate-180"
								/>
							</summary>
							<nav aria-label="On this page" className="px-3 pb-3">
								<KbToc headings={article.headings} activeId={activeHeadingId} />
							</nav>
						</details>
					)}

					<div
						className={cn(DESCRIPTION_PROSE, "[&_:is(h1,h2,h3)]:scroll-mt-16")}
						// Server-rendered from the published article by `prosekitArticleFromJSON`, which sanitises links first.
						// biome-ignore lint/security/noDangerouslySetInnerHtml: sanitised server-side HTML of the published copy
						dangerouslySetInnerHTML={{ __html: article.html }}
					/>

					<KbArticleFeedback articleId={article.id} />

					<KbPrevNext orgSlug={orgSlug} collectionSlug={collection.slug} previous={previous} next={next} />
				</article>
			</Page>
		</>
	);
}

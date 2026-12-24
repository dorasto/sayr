import { Avatar, AvatarFallback, AvatarImage } from "@repo/ui/components/avatar";
import { Button } from "@repo/ui/components/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
	DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { cn } from "@repo/ui/lib/utils";
import { formatDateCompact, getInitials } from "@repo/util";
import {
	IconArrowDown,
	IconArrowUp,
	IconDots,
	IconEyeOff,
	IconFolder,
	IconThumbDown,
	IconThumbUp,
	IconTrash,
} from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { STATUS_CONFIG } from "@/components/board/config/field-config";
import type { BoardEntityCardProps, BoardEntityRowProps } from "@/components/board/core/entity";
import { useKnowledgeBaseContext } from "../knowledge-base-context";
import { DeleteArticleDialog } from "../knowledge-base-dialogs";
import { type ArticleItem, type ArticleStatus, getArticleStatus, getArticleUpdatedAt } from "./article-board-model";

/** Draft and Published reuse the task status glyphs (backlog's dashed circle, done's check). */
export const ARTICLE_STATUS_CONFIG: Record<
	ArticleStatus,
	{ label: string; color: string; icon: (className: string) => React.ReactNode }
> = {
	draft: { label: "Draft", color: STATUS_CONFIG.backlog.color, icon: STATUS_CONFIG.backlog.icon },
	published: { label: "Published", color: STATUS_CONFIG.done.color, icon: STATUS_CONFIG.done.icon },
};

function ArticleStatusGlyph({ article }: { article: ArticleItem }) {
	const status = getArticleStatus(article);
	const config = ARTICLE_STATUS_CONFIG[status];
	return (
		<span
			className="relative flex size-4 shrink-0 items-center justify-center"
			title={article.hasUnpublishedChanges ? `${config.label}, with unpublished changes` : config.label}
		>
			{config.icon("size-3.5")}
			{article.hasUnpublishedChanges && (
				<span className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-primary" aria-hidden />
			)}
		</span>
	);
}

/** Private article, or an article in a private collection: readers can't see it either way. */
function PrivateMarker({ article }: { article: ArticleItem }) {
	const title =
		article.visible === "private"
			? "Private article"
			: article.collection?.visible === "private"
				? "In a private collection"
				: null;
	if (!title) return null;
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<span className="shrink-0 text-muted-foreground">
						<IconEyeOff className="size-3.5" />
					</span>
				}
			/>
			<TooltipContent>{title}</TooltipContent>
		</Tooltip>
	);
}

function UpdatedAt({ article, className }: { article: ArticleItem; className?: string }) {
	const updatedAt = getArticleUpdatedAt(article);
	if (!updatedAt) return null;
	return <time className={cn("shrink-0 tabular-nums", className)}>{formatDateCompact(updatedAt)}</time>;
}

/** Readers' up and down votes (SAY-128), muted; nothing when there are none. */
function VoteCounts({ article }: { article: ArticleItem }) {
	const { up, down } = article.votes;
	if (!up && !down) return null;
	return (
		<span
			title={`${up} helpful, ${down} not helpful`}
			className="flex shrink-0 items-center gap-1.5 tabular-nums text-muted-foreground"
		>
			<span className="flex items-center gap-0.5">
				<IconThumbUp className="size-3.5" />
				{up}
			</span>
			<span className="flex items-center gap-0.5">
				<IconThumbDown className="size-3.5" />
				{down}
			</span>
		</span>
	);
}

function AuthorAvatar({ article }: { article: ArticleItem }) {
	const author = article.author;
	if (!author) return <span className="size-4 shrink-0" aria-hidden />;
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<Avatar className="size-4 shrink-0">
						<AvatarImage src={author.image ?? undefined} alt={author.name} />
						<AvatarFallback className="text-[8px]">{getInitials(author.name)}</AvatarFallback>
					</Avatar>
				}
			/>
			<TooltipContent>{author.displayName || author.name}</TooltipContent>
		</Tooltip>
	);
}

/** Move up/down, move to another collection, delete. Only the actions the viewer may take are shown. */
function ArticleRowMenu({ article }: { article: ArticleItem }) {
	const { collections, items, access, actions } = useKnowledgeBaseContext();
	const [deleteOpen, setDeleteOpen] = useState(false);
	const siblings = items.filter((item) => item.collectionId === article.collectionId);
	const index = siblings.findIndex((item) => item.id === article.id);
	const canEdit = access.canEditArticles && !access.overLimit;
	const otherCollections = collections.filter((c) => c.id !== article.collectionId);

	if (!canEdit && !access.canDeleteArticles) return null;

	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger
					render={
						<Button
							variant="ghost"
							size="icon"
							className="size-6 shrink-0 opacity-0 group-hover:opacity-100 data-popup-open:opacity-100"
							aria-label="Article actions"
							onClick={(event) => event.preventDefault()}
						/>
					}
				>
					<IconDots className="size-3.5" />
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="w-48">
					{canEdit && (
						<>
							<DropdownMenuItem disabled={index <= 0} onClick={() => void actions.moveArticle(article.id, "up")}>
								<IconArrowUp className="size-3.5" /> Move up
							</DropdownMenuItem>
							<DropdownMenuItem
								disabled={index < 0 || index >= siblings.length - 1}
								onClick={() => void actions.moveArticle(article.id, "down")}
							>
								<IconArrowDown className="size-3.5" /> Move down
							</DropdownMenuItem>
							{/* Moving a published article changes where readers find it: publishers only. */}
							{otherCollections.length > 0 && (!article.publishedAt || access.canPublish) && (
								<DropdownMenuSub>
									<DropdownMenuSubTrigger>
										<IconFolder className="size-3.5" /> Move to collection
									</DropdownMenuSubTrigger>
									<DropdownMenuSubContent>
										{otherCollections.map((collection) => (
											<DropdownMenuItem
												key={collection.id}
												onClick={() =>
													void actions.updateArticle(article.id, { collectionId: collection.id })
												}
											>
												<span className="truncate">{collection.name}</span>
												{collection.visible === "private" && (
													<IconEyeOff className="ml-auto size-3.5 text-muted-foreground" />
												)}
											</DropdownMenuItem>
										))}
									</DropdownMenuSubContent>
								</DropdownMenuSub>
							)}
						</>
					)}
					{canEdit && access.canDeleteArticles && <DropdownMenuSeparator />}
					{access.canDeleteArticles && (
						<DropdownMenuItem
							onClick={() => setDeleteOpen(true)}
							className="text-destructive focus:text-destructive"
						>
							<IconTrash className="size-3.5" /> Delete
						</DropdownMenuItem>
					)}
				</DropdownMenuContent>
			</DropdownMenu>
			<DeleteArticleDialog article={deleteOpen ? article : null} onClose={() => setDeleteOpen(false)} />
		</>
	);
}

/**
 * One article in the knowledge base list, laid out like a task row: status glyph (with a dot for unpublished
 * changes), title, tags, a private marker, then author and last update on the right. Links to the article page.
 */
export function ArticleBoardRow({ item: article }: BoardEntityRowProps<ArticleItem>) {
	return (
		<div className="group flex h-7 items-center gap-2 rounded-xl px-2 text-xs transition-all hover:bg-accent">
			<Link
				to="/$orgId/kb/$collectionId/$articleId"
				params={{ orgId: article.organizationId, collectionId: article.collectionId, articleId: article.id }}
				className="flex min-w-0 flex-1 items-center gap-2"
			>
				<ArticleStatusGlyph article={article} />
				<span className={cn("min-w-0 truncate text-sm text-foreground", !article.title && "text-muted-foreground")}>
					{article.title || "Untitled"}
				</span>
				<span className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
					{article.tags.slice(0, 3).map((tag) => (
						<span
							key={tag.id}
							className="shrink-0 truncate rounded-md border px-1.5 text-[11px] text-muted-foreground"
						>
							{tag.name}
						</span>
					))}
				</span>
				<PrivateMarker article={article} />
				<VoteCounts article={article} />
				<UpdatedAt article={article} className="text-muted-foreground" />
				<AuthorAvatar article={article} />
			</Link>
			<ArticleRowMenu article={article} />
		</div>
	);
}

/** The kanban card: title over collection, tags and the same trailing details as the row. */
export function ArticleBoardCard({ item: article }: BoardEntityCardProps<ArticleItem>) {
	return (
		<Link
			to="/$orgId/kb/$collectionId/$articleId"
			params={{ orgId: article.organizationId, collectionId: article.collectionId, articleId: article.id }}
			className={cn(
				"group flex flex-col gap-2 rounded-lg border bg-card p-3 text-xs transition-colors hover:bg-accent"
			)}
		>
			<div className="flex items-start gap-2">
				<ArticleStatusGlyph article={article} />
				<span className={cn("min-w-0 flex-1 text-sm text-foreground", !article.title && "text-muted-foreground")}>
					{article.title || "Untitled"}
				</span>
				<PrivateMarker article={article} />
			</div>
			<div className="flex items-center gap-2 text-muted-foreground">
				<span className="min-w-0 flex-1 truncate">{article.collection?.name}</span>
				<VoteCounts article={article} />
				<UpdatedAt article={article} />
				<AuthorAvatar article={article} />
			</div>
		</Link>
	);
}

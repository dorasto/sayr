import { Avatar, AvatarFallback, AvatarImage } from "@repo/ui/components/avatar";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@repo/ui/components/select";
import { cn } from "@repo/ui/lib/utils";
import { ensureCdnUrl, formatDateCompact, getInitials } from "@repo/util";
import { IconBook, IconTrash, IconUsers } from "@tabler/icons-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { VISIBILITY_CONFIG } from "@/components/board/config/field-config";
import { PageHeader } from "@/components/generic/PageHeader";
import { Page } from "@/components/generic/page";
import {
	type ArticleItem,
	getArticleStatus,
	getArticleUpdatedAt,
	isArticleLive,
	type KbVisibility,
} from "@/components/knowledge-base/board/article-board-model";
import { ARTICLE_STATUS_CONFIG } from "@/components/knowledge-base/board/article-board-row";
import { KbArticleTags } from "@/components/knowledge-base/kb-article-tags";
import { useKnowledgeBaseContext } from "@/components/knowledge-base/knowledge-base-context";
import { DeleteArticleDialog } from "@/components/knowledge-base/knowledge-base-dialogs";
import { useKbTagActions } from "@/components/knowledge-base/use-kb-tag-actions";
import { useKnowledgeBaseLiveUpdates } from "@/components/knowledge-base/use-knowledge-base";

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div className="grid grid-cols-[8rem_1fr] items-center gap-3 min-h-8">
			<Label className="text-xs text-muted-foreground">{label}</Label>
			<div className="min-w-0 text-sm">{children}</div>
		</div>
	);
}

/**
 * A text field that saves on blur or Enter, and resets if the save fails. An empty value resets too, unless
 * `allowEmpty`. `onDraftChange` reports what's typed but not yet saved.
 */
function InlineText({
	value,
	disabled,
	maxLength,
	mono,
	allowEmpty,
	placeholder,
	autoFocus,
	onDraftChange,
	onSave,
}: {
	value: string;
	disabled: boolean;
	maxLength: number;
	mono?: boolean;
	allowEmpty?: boolean;
	placeholder?: string;
	autoFocus?: boolean;
	onDraftChange?: (draft: string) => void;
	onSave: (next: string) => Promise<boolean>;
}) {
	const [draft, setDraft] = useState(value);
	useEffect(() => setDraft(value), [value]);
	useEffect(() => onDraftChange?.(draft), [draft, onDraftChange]);
	const commit = async () => {
		const next = draft.trim();
		if (next === value || (!next && !allowEmpty)) {
			setDraft(value);
			return;
		}
		if (!(await onSave(next))) setDraft(value);
	};
	return (
		<Input
			value={draft}
			disabled={disabled}
			maxLength={maxLength}
			placeholder={placeholder}
			autoFocus={autoFocus}
			className={cn("h-8", mono && "font-mono text-xs")}
			onChange={(event) => setDraft(event.target.value)}
			onBlur={() => void commit()}
			onKeyDown={(event) => {
				if (event.key === "Enter") event.currentTarget.blur();
				if (event.key === "Escape") {
					setDraft(value);
					event.currentTarget.blur();
				}
			}}
		/>
	);
}

function ArticleDetails({
	article,
	onTitleDraftChange,
}: {
	article: ArticleItem;
	onTitleDraftChange: (draft: string) => void;
}) {
	const { organization, collections, tags, access, actions } = useKnowledgeBaseContext();
	const tagActions = useKbTagActions(organization.id);
	const canEdit = access.canEditArticles && !access.overLimit;
	const status = getArticleStatus(article);
	const statusConfig = ARTICLE_STATUS_CONFIG[status];
	const updatedAt = getArticleUpdatedAt(article);
	const live = isArticleLive(article);

	const editCheck = access.check({
		type: "editArticle",
		visibility: article.visible,
		collectionVisibility: article.collection?.visible ?? "public",
	});
	const readOnlyReason = !editCheck.allowed ? editCheck.message : null;
	const editable = canEdit && editCheck.allowed;

	const setVisibility = (next: KbVisibility) => {
		if (next !== article.visible) void actions.updateArticle(article.id, { visible: next });
	};
	const privateCheck = access.check({
		type: "editArticle",
		visibility: article.visible,
		collectionVisibility: article.collection?.visible ?? "public",
		nextVisibility: "private",
	});

	return (
		<div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6">
			{readOnlyReason && <p className="text-xs text-muted-foreground">{readOnlyReason}</p>}
			<div className="flex flex-col gap-2">
				<DetailRow label="Title">
					<InlineText
						value={article.title}
						maxLength={300}
						disabled={!editable}
						allowEmpty
						placeholder="Untitled"
						autoFocus={!article.title}
						onDraftChange={onTitleDraftChange}
						onSave={(title) => actions.updateArticle(article.id, { title })}
					/>
				</DetailRow>
				<DetailRow label="Slug">
					<InlineText
						value={article.slug}
						maxLength={200}
						mono
						disabled={!editable}
						onSave={(slug) => actions.updateArticle(article.id, { slug })}
					/>
				</DetailRow>
				<DetailRow label="Collection">
					<Select
						value={article.collectionId}
						disabled={!editable}
						onValueChange={(value) => {
							const collectionId = String(value);
							if (collectionId !== article.collectionId)
								void actions.updateArticle(article.id, { collectionId });
						}}
					>
						<SelectTrigger className="h-8 text-xs">
							<SelectValue>
								{(value: string) => collections.find((c) => c.id === value)?.name ?? "Collection"}
							</SelectValue>
						</SelectTrigger>
						<SelectContent>
							{collections.map((c) => (
								<SelectItem key={c.id} value={c.id} className="text-xs">
									{c.name}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</DetailRow>
				<DetailRow label="Visibility">
					<div className="flex gap-2">
						{(["public", "private"] as const).map((option) => (
							<Button
								key={option}
								type="button"
								size="sm"
								variant={article.visible === option ? "secondary" : "outline"}
								className="gap-1.5"
								disabled={
									!editable ||
									!access.canPublish ||
									(option === "private" && article.visible !== "private" && !privateCheck.allowed)
								}
								onClick={() => setVisibility(option)}
							>
								{VISIBILITY_CONFIG[option].icon("size-3.5")}
								{VISIBILITY_CONFIG[option].label}
							</Button>
						))}
					</div>
				</DetailRow>
				<DetailRow label="Status">
					<span className="flex items-center gap-2">
						{statusConfig.icon("size-3.5")}
						{statusConfig.label}
						{article.hasUnpublishedChanges && (
							<span className="text-muted-foreground">· Unpublished changes</span>
						)}
						<span className="text-muted-foreground">
							{live ? "· On your public knowledge base" : "· Not public"}
						</span>
					</span>
				</DetailRow>
				<DetailRow label="Tags">
					<KbArticleTags
						article={article}
						tags={tags}
						editable={editable}
						onChange={(tagIds) => void actions.setArticleTags(article.id, tagIds)}
						onCreate={
							access.canManageTags
								? async (name) =>
										(await tagActions.createTag({ name, color: "#cccccc", visible: "public" }))?.id ?? null
								: undefined
						}
					/>
				</DetailRow>
				<DetailRow label="Author">
					{article.author ? (
						<span className="flex items-center gap-2">
							<Avatar className="size-4">
								<AvatarImage src={article.author.image ?? undefined} alt={article.author.name} />
								<AvatarFallback className="text-[8px]">{getInitials(article.author.name)}</AvatarFallback>
							</Avatar>
							{article.author.displayName || article.author.name}
						</span>
					) : (
						<span className="text-muted-foreground">Unknown</span>
					)}
				</DetailRow>
				{updatedAt && (
					<DetailRow label="Updated">
						<time className="tabular-nums">{formatDateCompact(updatedAt)}</time>
					</DetailRow>
				)}
			</div>
			<div className="flex min-h-48 items-center justify-center rounded-lg border border-dashed text-xs text-muted-foreground">
				Editing article content isn't available yet.
			</div>
		</div>
	);
}

// Discards waiting to run, by article id. Deferred so a remount of the same article (React StrictMode in dev runs
// effect cleanups straight after mounting) cancels it instead of deleting the article it just created.
const pendingDiscards = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Removes the article when you leave it blank (no title, no content, never published): "New article" creates it
 * straight away, so backing out shouldn't leave an untitled draft behind. The server only deletes it if it's still
 * blank and yours. Skipped when there's unsaved text in the title box, whose save on blur would race the delete.
 */
function useDiscardBlankArticleOnLeave(article: ArticleItem | null, titleDraft: React.RefObject<string>) {
	const { actions } = useKnowledgeBaseContext();
	const latest = useRef({ article, actions });
	latest.current = { article, actions };
	const articleId = article?.id;

	useEffect(() => {
		if (!articleId) return;
		const pending = pendingDiscards.get(articleId);
		if (pending) {
			clearTimeout(pending);
			pendingDiscards.delete(articleId);
		}
		const discardIfBlank = () => {
			const current = latest.current.article;
			if (!current || current.id !== articleId) return false;
			if (current.title || current.publishedAt || titleDraft.current.trim()) return false;
			void latest.current.actions.discardArticle(articleId);
			return true;
		};
		window.addEventListener("pagehide", discardIfBlank);
		return () => {
			window.removeEventListener("pagehide", discardIfBlank);
			pendingDiscards.set(
				articleId,
				setTimeout(() => {
					pendingDiscards.delete(articleId);
					discardIfBlank();
				}, 0)
			);
		};
	}, [articleId, titleDraft]);
}

/**
 * One knowledge base article in the admin (SAY-120): its details (title, slug, collection, visibility) and status.
 * The content editor replaces the empty area below the details in SAY-122. Must be inside KnowledgeBaseProvider.
 */
export default function KnowledgeBaseArticlePage({ articleId }: { articleId: string }) {
	useKnowledgeBaseLiveUpdates();
	const { organization, items, isLoading, access } = useKnowledgeBaseContext();
	const navigate = useNavigate();
	const [deleteOpen, setDeleteOpen] = useState(false);
	const article = items.find((item) => item.id === articleId) ?? null;
	const titleDraft = useRef("");
	useDiscardBlankArticleOnLeave(article, titleDraft);

	const header = (
		<PageHeader.Identity
			actions={
				article && access.canDeleteArticles ? (
					<Button
						variant="ghost"
						size="sm"
						className="h-6 gap-1 text-xs text-muted-foreground"
						onClick={() => setDeleteOpen(true)}
					>
						<IconTrash className="size-3.5" />
						Delete
					</Button>
				) : null
			}
		>
			<Link to="/$orgId" params={{ orgId: organization.id }}>
				<Button variant={"primary"} className="w-fit text-xs p-1 h-auto rounded-lg bg-transparent" size={"sm"}>
					<Avatar className="h-4 w-4">
						<AvatarImage src={organization.logo ? ensureCdnUrl(organization.logo) : ""} alt={organization.name} />
						<AvatarFallback className="rounded-md uppercase text-xs">
							<IconUsers className="h-3 w-3" />
						</AvatarFallback>
					</Avatar>
					<span>{organization.name}</span>
				</Button>
			</Link>
			<span className="text-muted-foreground text-xs">/</span>
			<Link to="/$orgId/knowledge-base" params={{ orgId: organization.id }}>
				<Button
					variant={"primary"}
					className="w-fit text-xs p-1 h-auto rounded-lg bg-transparent gap-1"
					size={"sm"}
				>
					<IconBook className="size-3.5 text-muted-foreground" />
					<span>Knowledge base</span>
				</Button>
			</Link>
			{article && (
				<>
					<span className="text-muted-foreground text-xs">/</span>
					<span className={cn("min-w-0 truncate px-1 text-xs", !article.title && "text-muted-foreground")}>
						{article.title || "Untitled"}
					</span>
				</>
			)}
		</PageHeader.Identity>
	);

	return (
		<Page header={header} className="h-full">
			<div className="h-full overflow-y-auto">
				{article ? (
					<ArticleDetails
						article={article}
						onTitleDraftChange={(draft) => {
							titleDraft.current = draft;
						}}
					/>
				) : isLoading ? (
					<div className="m-6 h-24 animate-pulse rounded-lg bg-muted/40" />
				) : (
					<div className="m-6 flex flex-col items-center gap-3 rounded-lg border border-dashed p-12 text-center">
						<p className="text-sm text-muted-foreground">This article doesn't exist or was deleted.</p>
						<Link to="/$orgId/knowledge-base" params={{ orgId: organization.id }}>
							<Button size="sm" variant="outline">
								Back to the knowledge base
							</Button>
						</Link>
					</div>
				)}
			</div>
			<DeleteArticleDialog
				article={deleteOpen ? article : null}
				onClose={() => setDeleteOpen(false)}
				onDeleted={() => void navigate({ to: "/$orgId/knowledge-base", params: { orgId: organization.id } })}
			/>
		</Page>
	);
}

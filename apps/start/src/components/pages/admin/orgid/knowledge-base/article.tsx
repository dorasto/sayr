import { Alert, AlertDescription, AlertTitle } from "@repo/ui/components/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@repo/ui/components/avatar";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@repo/ui/components/select";
import { useStateManagement } from "@repo/ui/hooks/useStateManagement.ts";
import { cn } from "@repo/ui/lib/utils";
import { ensureCdnUrl, formatDateCompact, getInitials } from "@repo/util";
import {
	IconAlertTriangle,
	IconBook,
	IconLayoutSidebarRight,
	IconLayoutSidebarRightFilled,
	IconTrash,
	IconUsers,
} from "@tabler/icons-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { VISIBILITY_CONFIG } from "@/components/board/config/field-config";
import { PageHeader } from "@/components/generic/PageHeader";
import { Page } from "@/components/generic/page";
import { usePage, usePanel } from "@/components/generic/use-page";
import { SubWrapper } from "@/components/generic/wrapper";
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
import { DeleteArticleDialog, DiscardDraftDialog } from "@/components/knowledge-base/knowledge-base-dialogs";
import { type KbDraftStatus, useKbArticleDraft } from "@/components/knowledge-base/use-kb-article-draft";
import { useKbTagActions } from "@/components/knowledge-base/use-kb-tag-actions";
import { useKnowledgeBaseLiveUpdates } from "@/components/knowledge-base/use-knowledge-base";
import Editor from "@/components/prosekit/editor";
import { useLayoutOrganization } from "@/contexts/ContextOrg";
import type { MentionContext } from "@/hooks/useMentionUsers";
import { sidebarActions } from "@/lib/sidebar/sidebar-store";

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
	className,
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
	className?: string;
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
			className={cn("h-8", mono && "font-mono text-xs", className)}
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

/** Whether the viewer can edit this article, and why not if the plan blocks it. */
function useArticleEditable(article: ArticleItem | null) {
	const { access } = useKnowledgeBaseContext();
	if (!article) return { editable: false, readOnlyReason: null };
	const editCheck = access.check({
		type: "editArticle",
		visibility: article.visible,
		collectionVisibility: article.collection?.visible ?? "public",
	});
	return {
		editable: access.canEditArticles && !access.overLimit && editCheck.allowed,
		readOnlyReason: editCheck.allowed ? null : editCheck.message,
	};
}

/** The right panel: slug, collection, visibility, status, tags, author. Reads the article from context. */
function ArticleDetailsPanel({ articleId }: { articleId: string }) {
	const { organization, collections, tags, items, access, actions } = useKnowledgeBaseContext();
	const tagActions = useKbTagActions(organization.id);
	const article = items.find((item) => item.id === articleId) ?? null;
	const { editable } = useArticleEditable(article);
	if (!article) return null;

	const status = getArticleStatus(article);
	const statusConfig = ARTICLE_STATUS_CONFIG[status];
	const updatedAt = getArticleUpdatedAt(article);
	const live = isArticleLive(article);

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
		<div className="flex flex-col gap-2">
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
						if (collectionId !== article.collectionId) void actions.updateArticle(article.id, { collectionId });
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
					{article.hasUnpublishedChanges && <span className="text-muted-foreground">· Unpublished changes</span>}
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
	);
}

// Discards waiting to run, by article id. Deferred so a remount of the same article (React StrictMode in dev runs
// effect cleanups straight after mounting) cancels it instead of deleting the article it just created.
const pendingDiscards = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Removes the article when you leave it blank (no title, no content, never published): "New article" creates it
 * straight away, so backing out shouldn't leave an untitled draft behind. The server only deletes it if it's still
 * blank and yours. Skipped when there's text in the title box or the editor, whose save on leave would race the
 * delete.
 */
function useDiscardBlankArticleOnLeave(
	article: ArticleItem | null,
	titleDraft: React.RefObject<string>,
	hasContent: () => boolean
) {
	const { actions } = useKnowledgeBaseContext();
	const latest = useRef({ article, actions, hasContent });
	latest.current = { article, actions, hasContent };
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
			if (current.title || current.publishedAt || titleDraft.current.trim() || latest.current.hasContent()) {
				return false;
			}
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

const STATUS_TEXT: Record<KbDraftStatus, string> = {
	loading: "",
	saved: "Saved",
	unsaved: "Unsaved changes",
	saving: "Saving...",
	offline: "Offline, changes kept on this device",
	conflict: "Not saved",
	error: "Not saved",
};

const ARTICLE_PANEL_ID = "kb-article-panel";

/**
 * One knowledge base article in the admin: the title and the shared draft editor (SAY-122) in the main area, its
 * details in the right panel. Must be inside KnowledgeBaseProvider.
 */
export default function KnowledgeBaseArticlePage({ articleId }: { articleId: string }) {
	useKnowledgeBaseLiveUpdates();
	const { organization, items, isLoading, access, actions } = useKnowledgeBaseContext();
	const { categories } = useLayoutOrganization();
	const navigate = useNavigate();
	const [deleteOpen, setDeleteOpen] = useState(false);
	const [discardOpen, setDiscardOpen] = useState(false);
	const article = items.find((item) => item.id === articleId) ?? null;
	const { editable, readOnlyReason } = useArticleEditable(article);
	const titleDraft = useRef("");
	const { setValue: setMentionContext } = useStateManagement<MentionContext | null>("mentionContext", null);
	const { setPanelContent, closePanel } = usePage();
	const panel = usePanel(ARTICLE_PANEL_ID);

	const isPrivate = article?.visible === "private" || article?.collection?.visible === "private";
	const draft = useKbArticleDraft({
		orgId: organization.id,
		articleId,
		editable,
		// Until the article loads, assume private so nothing is uploaded as a public file by mistake.
		mediaVisibility: !article || isPrivate ? "internal" : "public",
	});
	useDiscardBlankArticleOnLeave(article, titleDraft, draft.hasContent);

	// So the editor's @-mentions can list the org's members.
	useEffect(() => {
		setMentionContext({ orgId: organization.id, orgShortId: organization.shortId });
	}, [organization.id, organization.shortId, setMentionContext]);

	useEffect(() => {
		if (!panel.isRegistered) return;
		setPanelContent(ARTICLE_PANEL_ID, <ArticleDetailsPanel articleId={articleId} />);
	}, [panel.isRegistered, setPanelContent, articleId]);

	const conflictAuthor = draft.conflict?.updatedBy
		? organization.members.find((member) => member.user?.id === draft.conflict?.updatedBy)?.user
		: null;
	const statusText = draft.status === "error" && draft.error ? draft.error : STATUS_TEXT[draft.status];
	const canDiscard =
		editable && !!draft.draft?.publishedContent && !!article?.publishedAt && article.hasUnpublishedChanges;

	const header = (
		<PageHeader.Identity
			actions={
				<div className="flex items-center gap-2">
					{article && editable && statusText && (
						<span className="text-xs text-muted-foreground">{statusText}</span>
					)}
					{canDiscard && (
						<Button
							variant="ghost"
							size="sm"
							className="h-6 text-xs text-muted-foreground"
							onClick={() => setDiscardOpen(true)}
						>
							Discard changes
						</Button>
					)}
					{article && access.canDeleteArticles && (
						<Button
							variant="ghost"
							size="sm"
							className="h-6 gap-1 text-xs text-muted-foreground"
							onClick={() => setDeleteOpen(true)}
						>
							<IconTrash className="size-3.5" />
							Delete
						</Button>
					)}
					<Button
						variant="primary"
						className={cn("gap-2 h-6 w-fit bg-accent border-transparent p-1", !panel.isOpen && "bg-transparent")}
						onClick={() =>
							panel.isOpen ? closePanel(ARTICLE_PANEL_ID) : sidebarActions.setOpen(ARTICLE_PANEL_ID, true)
						}
					>
						{panel.isOpen ? <IconLayoutSidebarRightFilled /> : <IconLayoutSidebarRight />}
					</Button>
				</div>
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
		<Page
			header={header}
			className="h-full"
			panels={{ right: { id: ARTICLE_PANEL_ID, header: { title: "Details" }, defaultOpen: true } }}
		>
			<div className="h-full overflow-y-auto">
				{article ? (
					<SubWrapper style="compact" className="max-w-4xl gap-3">
						{readOnlyReason && <p className="text-xs text-muted-foreground">{readOnlyReason}</p>}
						<InlineText
							value={article.title}
							maxLength={300}
							disabled={!editable}
							allowEmpty
							placeholder="Untitled"
							autoFocus={!article.title}
							className="h-auto border-none bg-transparent px-0 text-2xl font-bold shadow-none focus-visible:ring-0 md:text-2xl dark:bg-transparent"
							onDraftChange={(next) => {
								titleDraft.current = next;
							}}
							onSave={(title) => actions.updateArticle(article.id, { title })}
						/>
						{draft.conflict && (
							<Alert>
								<IconAlertTriangle className="size-4" />
								<AlertTitle>
									{conflictAuthor ? conflictAuthor.displayName || conflictAuthor.name : "Someone else"} saved
									this draft while you were editing
								</AlertTitle>
								<AlertDescription className="text-xs text-muted-foreground">
									<span>
										Your changes aren't saved. Keep yours to replace theirs, or take theirs and lose yours.
									</span>
									<span className="mt-2 flex gap-2">
										<Button size="sm" variant="outline" onClick={draft.takeTheirs}>
											Use theirs
										</Button>
										<Button size="sm" variant="secondary" onClick={draft.keepMine}>
											Keep mine
										</Button>
									</span>
								</AlertDescription>
							</Alert>
						)}
						{draft.loadError ? (
							<p className="text-xs text-muted-foreground">{draft.loadError}</p>
						) : draft.editorContent ? (
							<Editor
								key={`${articleId}-${draft.editorVersion}`}
								defaultContent={draft.editorContent}
								readonly={!editable}
								firstLinePlaceholder="Write something, or press / for blocks"
								categories={categories}
								hideBlockHandle={true}
								onChange={draft.onChange}
								onMenuOpenChange={draft.onMenuOpenChange}
								onBlur={draft.flush}
							/>
						) : (
							<div className="h-24 animate-pulse rounded-lg bg-muted/40" />
						)}
					</SubWrapper>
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
			<DiscardDraftDialog open={discardOpen} onClose={() => setDiscardOpen(false)} onConfirm={draft.discard} />
		</Page>
	);
}

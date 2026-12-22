import { Alert, AlertDescription, AlertTitle } from "@repo/ui/components/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@repo/ui/components/avatar";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@repo/ui/components/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import {
	ComboBox,
	ComboBoxContent,
	ComboBoxEmpty,
	ComboBoxGroup,
	ComboBoxItem,
	ComboBoxList,
	ComboBoxSearch,
	ComboBoxTrigger,
	ComboBoxValue,
} from "@repo/ui/components/tomui/combo-box-unified";
import { useStateManagement } from "@repo/ui/hooks/useStateManagement.ts";
import { cn } from "@repo/ui/lib/utils";
import { ensureCdnUrl, formatDateCompact, getInitials } from "@repo/util";
import {
	IconAlertTriangle,
	IconBook,
	IconClock,
	IconFolder,
	IconLayoutSidebarRight,
	IconLayoutSidebarRightFilled,
	IconLink,
	IconTrash,
	IconUsers,
} from "@tabler/icons-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/generic/PageHeader";
import { Page } from "@/components/generic/page";
import { usePage, usePanel } from "@/components/generic/use-page";
import { SubWrapper } from "@/components/generic/wrapper";
import {
	type ArticleItem,
	getArticleStatus,
	getArticleUpdatedAt,
	isArticleLive,
} from "@/components/knowledge-base/board/article-board-model";
import { ARTICLE_STATUS_CONFIG } from "@/components/knowledge-base/board/article-board-row";
import { KbArticleTags } from "@/components/knowledge-base/kb-article-tags";
import { useKnowledgeBaseContext } from "@/components/knowledge-base/knowledge-base-context";
import { DeleteArticleDialog, DiscardDraftDialog } from "@/components/knowledge-base/knowledge-base-dialogs";
import { type KbDraftStatus, useKbArticleDraft } from "@/components/knowledge-base/use-kb-article-draft";
import { useKbTagActions } from "@/components/knowledge-base/use-kb-tag-actions";
import { useKnowledgeBaseLiveUpdates } from "@/components/knowledge-base/use-knowledge-base";
import Editor from "@/components/prosekit/editor";
import { getVisibilityOptions } from "@/components/tasks/actions";
import { useLayoutOrganization } from "@/contexts/ContextOrg";
import type { MentionContext } from "@/hooks/useMentionUsers";
import { sidebarActions } from "@/lib/sidebar/sidebar-store";

/**
 * A text field that saves on blur or Enter, and resets if the save fails. An empty value resets too, unless
 * `allowEmpty`. `onDraftChange` reports what's typed but not yet saved.
 */
function InlineText({
	value,
	disabled,
	maxLength,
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
			className={cn("h-8", className)}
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

/** Trigger style for the panel's fields, the same as the task and release panels' sidebar fields. */
const FIELD_TRIGGER = "bg-transparent p-1 h-auto w-fit";
const FIELD_ROW = "flex h-[26px] w-fit items-center gap-2 p-1 text-xs";

/** Edits the slug in a popover, like the collection popover. */
function SlugField({ article, editable }: { article: ArticleItem; editable: boolean }) {
	const { actions } = useKnowledgeBaseContext();
	const [open, setOpen] = useState(false);
	const [slug, setSlug] = useState(article.slug);
	const [saving, setSaving] = useState(false);
	useEffect(() => {
		if (open) setSlug(article.slug);
	}, [open, article.slug]);
	const next = slug.trim();
	const submit = async () => {
		if (!next || next === article.slug) return setOpen(false);
		setSaving(true);
		const ok = await actions.updateArticle(article.id, { slug: next });
		setSaving(false);
		if (ok) setOpen(false);
	};
	const label = (
		<>
			<IconLink className="h-4 w-4 text-muted-foreground" />
			<span className="truncate font-mono">{article.slug}</span>
		</>
	);
	if (!editable) return <span className={FIELD_ROW}>{label}</span>;
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				render={<Button variant="primary" className={cn("justify-start text-xs shadow-none", FIELD_TRIGGER)} />}
			>
				{label}
			</PopoverTrigger>
			<PopoverContent className="w-72 p-2" align="start">
				<InputGroup>
					<InputGroupInput
						value={slug}
						maxLength={200}
						placeholder="article-slug"
						className="font-mono text-xs"
						autoFocus
						onChange={(event) => setSlug(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter") void submit();
						}}
					/>
					<InputGroupAddon align="inline-end">
						<InputGroupButton variant="secondary" disabled={!next || saving} onClick={() => void submit()}>
							{saving ? "Saving..." : "Save"}
						</InputGroupButton>
					</InputGroupAddon>
				</InputGroup>
			</PopoverContent>
		</Popover>
	);
}

/**
 * The right panel: status, visibility, collection, slug, tags, author and last update, as a stack of sidebar fields
 * like the task and release panels (icon and value, no label column). Reads the article from context.
 */
function ArticleDetailsPanel({ articleId }: { articleId: string }) {
	const { organization, collections, tags, items, access, actions } = useKnowledgeBaseContext();
	const tagActions = useKbTagActions(organization.id);
	const article = items.find((item) => item.id === articleId) ?? null;
	const { editable } = useArticleEditable(article);
	if (!article) return null;

	const statusConfig = ARTICLE_STATUS_CONFIG[getArticleStatus(article)];
	const updatedAt = getArticleUpdatedAt(article);
	const visibility = getVisibilityOptions().find((option) => option.id === article.visible);
	const collection = collections.find((c) => c.id === article.collectionId);
	const privateBlocked = !access.check({
		type: "editArticle",
		visibility: article.visible,
		collectionVisibility: article.collection?.visible ?? "public",
		nextVisibility: "private",
	}).allowed;

	return (
		<div className="flex flex-col gap-2">
			<span className={FIELD_ROW}>
				{statusConfig.icon("h-4 w-4")}
				{statusConfig.label}
				{article.hasUnpublishedChanges && <span className="text-muted-foreground">Unpublished changes</span>}
				{article.publishedAt && !isArticleLive(article) && (
					<span className="text-muted-foreground">Not public</span>
				)}
			</span>

			<ComboBox
				value={article.visible}
				onValueChange={(value) => {
					if ((value === "public" || value === "private") && value !== article.visible) {
						void actions.updateArticle(article.id, { visible: value });
					}
				}}
			>
				<ComboBoxTrigger disabled={!editable || !access.canPublish} className={FIELD_TRIGGER}>
					<ComboBoxValue placeholder="Visibility">
						<div className="flex items-center gap-2">
							{visibility?.icon}
							<span className="truncate">{visibility?.label}</span>
						</div>
					</ComboBoxValue>
				</ComboBoxTrigger>
				<ComboBoxContent>
					<ComboBoxSearch icon placeholder="Change visibility..." />
					<ComboBoxList>
						<ComboBoxEmpty>Not found</ComboBoxEmpty>
						<ComboBoxGroup>
							{getVisibilityOptions().map((option) => (
								<ComboBoxItem
									key={option.id}
									value={option.id}
									disabled={option.id === "private" && article.visible !== "private" && privateBlocked}
								>
									{option.icon}
									<div className="ml-2 flex flex-col">
										<span>{option.label}</span>
										{option.description && (
											<span className="text-xs text-muted-foreground">{option.description}</span>
										)}
									</div>
								</ComboBoxItem>
							))}
						</ComboBoxGroup>
					</ComboBoxList>
				</ComboBoxContent>
			</ComboBox>

			<ComboBox
				value={article.collectionId}
				onValueChange={(value) => {
					if (value && value !== article.collectionId)
						void actions.updateArticle(article.id, { collectionId: value });
				}}
			>
				<ComboBoxTrigger disabled={!editable} className={FIELD_TRIGGER}>
					<ComboBoxValue placeholder="Collection">
						<div className="flex items-center gap-2">
							<IconFolder className="h-4 w-4 text-muted-foreground" />
							<span className="truncate">{collection?.name ?? "Collection"}</span>
						</div>
					</ComboBoxValue>
				</ComboBoxTrigger>
				<ComboBoxContent>
					<ComboBoxSearch icon placeholder="Move to collection..." />
					<ComboBoxList>
						<ComboBoxEmpty>Not found</ComboBoxEmpty>
						<ComboBoxGroup>
							{collections.map((c) => (
								<ComboBoxItem key={c.id} value={c.id} searchValue={c.name}>
									<IconFolder className="h-4 w-4 text-muted-foreground" />
									<span className="ml-2">{c.name}</span>
								</ComboBoxItem>
							))}
						</ComboBoxGroup>
					</ComboBoxList>
				</ComboBoxContent>
			</ComboBox>

			<SlugField article={article} editable={editable} />

			<KbArticleTags
				article={article}
				tags={tags}
				editable={editable}
				triggerClassName={FIELD_TRIGGER}
				onChange={(tagIds) => void actions.setArticleTags(article.id, tagIds)}
				onCreate={
					access.canManageTags
						? async (name) =>
								(await tagActions.createTag({ name, color: "#cccccc", visible: "public" }))?.id ?? null
						: undefined
				}
			/>

			{article.author && (
				<span className={FIELD_ROW}>
					<Avatar className="h-4 w-4">
						<AvatarImage src={article.author.image ?? undefined} alt={article.author.name} />
						<AvatarFallback className="text-[8px]">{getInitials(article.author.name)}</AvatarFallback>
					</Avatar>
					{article.author.displayName || article.author.name}
				</span>
			)}

			{updatedAt && (
				<span className={cn(FIELD_ROW, "text-muted-foreground")}>
					<IconClock className="h-4 w-4" />
					<time className="tabular-nums">{formatDateCompact(updatedAt)}</time>
				</span>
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

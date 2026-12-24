import type { KbAdminArticle } from "@repo/database";
import { Alert, AlertDescription, AlertTitle } from "@repo/ui/components/alert";
import { Avatar, AvatarFallback, AvatarGroup, AvatarGroupCount, AvatarImage } from "@repo/ui/components/avatar";
import { Button } from "@repo/ui/components/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { headlessToast } from "@repo/ui/components/headless-toast";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { useStateManagement } from "@repo/ui/hooks/useStateManagement.ts";
import { cn } from "@repo/ui/lib/utils";
import { ensureCdnUrl, formatDateCompact, formatDateTime, generateSlug, getDisplayName, getInitials } from "@repo/util";
import {
	IconAlertTriangle,
	IconArrowBackUp,
	IconArrowLeft,
	IconBook,
	IconDots,
	IconEyeOff,
	IconFolder,
	IconInfoCircle,
	IconLayoutSidebarRight,
	IconLayoutSidebarRightFilled,
	IconLink,
	IconPencil,
	IconRocket,
	IconTrash,
	IconUsers,
} from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import type { NodeJSON } from "prosekit/core";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "@/components/generic/PageHeader";
import { Page } from "@/components/generic/page";
import { usePage, usePanel } from "@/components/generic/use-page";
import { SubWrapper } from "@/components/generic/wrapper";
import { ArticleFeedbackPanel } from "@/components/knowledge-base/article-feedback-panel";
import { ArticleHistoryPanel } from "@/components/knowledge-base/article-history-panel";
import { ArticleVersionView, RestoreVersionButton } from "@/components/knowledge-base/article-version-view";
import { type ArticleView, ArticleViewProvider, useArticleView } from "@/components/knowledge-base/article-view";
import {
	type ArticleItem,
	getArticleStatus,
	getArticleUpdatedAt,
	isArticleLive,
	upsertArticles,
} from "@/components/knowledge-base/board/article-board-model";
import { ARTICLE_STATUS_CONFIG } from "@/components/knowledge-base/board/article-board-row";
import { KbActorLabel } from "@/components/knowledge-base/kb-activity-item";
import { KbArticleTags } from "@/components/knowledge-base/kb-article-tags";
import { useKnowledgeBaseContext } from "@/components/knowledge-base/knowledge-base-context";
import {
	DeleteArticleDialog,
	DiscardDraftPopover,
	UnpublishArticlePopover,
} from "@/components/knowledge-base/knowledge-base-dialogs";
import {
	type KbDraftStatus,
	useKbArticleDraft,
	useKbDraftQuery,
} from "@/components/knowledge-base/use-kb-article-draft";
import { useKbDraftPresence } from "@/components/knowledge-base/use-kb-draft-presence";
import { useKbTagActions } from "@/components/knowledge-base/use-kb-tag-actions";
import {
	useKnowledgeBase,
	useKnowledgeBaseLiveUpdates,
	useSseClientId,
} from "@/components/knowledge-base/use-knowledge-base";
import { DiffViewer } from "@/components/prosekit/diff-viewer";
import Editor from "@/components/prosekit/editor";
import { getVisibilityOptions } from "@/components/tasks/actions";
import { useLayoutOrganization } from "@/contexts/ContextOrg";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import type { MentionContext } from "@/hooks/useMentionUsers";
import {
	getKbArticleSlugRedirectAction,
	publishKbArticleAction,
	restoreKbArticleVersionAction,
	unpublishKbArticleAction,
} from "@/lib/fetches/knowledge-base";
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
/**
 * A slug while it's being typed: lowercase letters, numbers and single hyphens, so spaces and symbols turn into "-"
 * as you go. A trailing hyphen is kept so you can keep typing; `generateSlug` trims it on save.
 */
function slugifyAsTyped(value: string) {
	return value
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+/, "");
}

function SlugField({ article, editable }: { article: ArticleItem; editable: boolean }) {
	const { organization, actions } = useKnowledgeBaseContext();
	const [open, setOpen] = useState(false);
	const [slug, setSlug] = useState(article.slug);
	const [saving, setSaving] = useState(false);
	useEffect(() => {
		if (open) setSlug(article.slug);
	}, [open, article.slug]);
	// Same rules as the server (`generateSlug`), which also checks no other article uses it.
	const next = generateSlug(slug);
	// An old slug that redirects to another article: taking it sends that article's old links here (SAY-125).
	const checkSlug = useDebouncedValue(next, 300);
	const redirect = useQuery({
		queryKey: ["kb-slug-redirect", organization.id, checkSlug],
		queryFn: async () => (await getKbArticleSlugRedirectAction(organization.id, checkSlug)).data ?? null,
		enabled: open && !!checkSlug && checkSlug !== article.slug,
		staleTime: 30_000,
	});
	const redirectsElsewhere =
		checkSlug === next && redirect.data && redirect.data.id !== article.id ? redirect.data : null;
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
						onChange={(event) => setSlug(slugifyAsTyped(event.target.value))}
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
				{redirectsElsewhere && (
					<p className="mt-2 flex gap-1.5 px-1 text-xs text-muted-foreground">
						<IconInfoCircle className="mt-px size-3.5 shrink-0" />
						<span>
							Old links to “{redirectsElsewhere.title || "Untitled"}” use this slug. Saving sends them here
							instead.
						</span>
					</p>
				)}
			</PopoverContent>
		</Popover>
	);
}

/** A muted "who and when" row; the full date and time on hover. */
function MetaRow({ date, children }: { date: Date | string | null; children: ReactNode }) {
	if (!date) return <span className={cn(FIELD_ROW, "gap-1 text-muted-foreground")}>{children}</span>;
	return (
		<Tooltip>
			<TooltipTrigger render={<span className={cn(FIELD_ROW, "gap-1 text-muted-foreground")} />}>
				{children}
			</TooltipTrigger>
			<TooltipContent side="left">{formatDateTime(date)}</TooltipContent>
		</Tooltip>
	);
}

/** Small header buttons in the panel's tab bar / header, like the panel toggle. */
const PANEL_HEADER_BUTTON = "h-6 w-fit gap-1 p-1 px-1.5 text-xs rounded-lg";

/** Runs a panel action, then switches the view if it worked. */
function useViewAction() {
	const { setView } = useArticleView();
	const [busy, setBusy] = useState(false);
	const run = async (action: () => Promise<boolean>, next: ArticleView) => {
		setBusy(true);
		const ok = await action();
		setBusy(false);
		if (ok) setView(next);
	};
	return { busy, run };
}

/** Tab bar action on Live: open the draft. A small amber dot when the draft has changes that aren't live yet. */
function ArticleEditAction() {
	const { editable, hasUnpublishedEdits, setView } = useArticleView();
	if (!editable) return null;
	return (
		<Button
			variant="primary"
			size="sm"
			className={cn(PANEL_HEADER_BUTTON, "bg-transparent")}
			tooltipText={hasUnpublishedEdits ? "The draft has changes that aren't published" : undefined}
			tooltipSide="bottom"
			onClick={() => setView({ kind: "draft" })}
		>
			<IconPencil className="size-3.5" />
			Edit
			{hasUnpublishedEdits && <span className="size-1.5 rounded-full bg-primary" />}
		</Button>
	);
}

/**
 * Page header actions on the draft: the save status (only while saving or when something's wrong), Back to live (saves first; the draft also saves itself a few
 * seconds after you stop typing), and Publish for people who can publish.
 */
function ArticleDraftBarActions() {
	const { editable, isPublished, canPublish, hasChanges, draftStatus, saveDraft, startReview, setView } =
		useArticleView();
	const { busy, run } = useViewAction();
	return (
		<>
			{editable && draftStatus && <span className="truncate px-1 text-xs text-muted-foreground">{draftStatus}</span>}
			{isPublished && (
				<Button
					variant="primary"
					size="sm"
					className={cn(HEADER_BUTTON, "bg-transparent")}
					disabled={busy}
					onClick={() => (editable ? void run(saveDraft, { kind: "live" }) : setView({ kind: "live" }))}
				>
					<IconArrowLeft className="size-3.5" />
					Back to live
				</Button>
			)}
			{canPublish && hasChanges && (
				<Button
					variant="default"
					size="sm"
					className={HEADER_BUTTON}
					disabled={busy}
					onClick={() => void run(startReview, { kind: "review", from: "draft" })}
				>
					<IconRocket className="size-3.5" />
					Publish
				</Button>
			)}
		</>
	);
}

/** A back arrow for the panel header's icon slot. */
function PanelBackButton({ onClick }: { onClick: () => void }) {
	return (
		<Button
			variant="ghost"
			size="sm"
			className="h-6 w-6 p-1"
			aria-label="Back"
			tooltipText="Back"
			tooltipSide="bottom"
			onClick={onClick}
		>
			<IconArrowLeft className="size-4" />
		</Button>
	);
}

/** Header back arrow while reviewing: returns to where Publish was pressed. */
function ArticleReviewBack() {
	const { view, setView } = useArticleView();
	return <PanelBackButton onClick={() => setView({ kind: view.kind === "review" ? view.from : "live" })} />;
}

/** Header back arrow on an old version: back to Live (History stays the active tab). */
function ArticleVersionBack() {
	const { setView } = useArticleView();
	return <PanelBackButton onClick={() => setView({ kind: "live" })} />;
}

/** The Details tab's first row: just the article's status. The draft being ahead shows as the dot on Edit. */
function ArticleStatusRow({ article }: { article: ArticleItem }) {
	const statusConfig = ARTICLE_STATUS_CONFIG[getArticleStatus(article)];
	return (
		<span className={FIELD_ROW}>
			{statusConfig.icon("h-4 w-4")}
			{statusConfig.label}
			{article.publishedAt && !isArticleLive(article) && <span className="text-muted-foreground">Not public</span>}
		</span>
	);
}

/**
 * The panel while reviewing before publishing (main area shows the changes against Live): what goes live, where, and
 * one confirm. Like WordPress's pre-publish sidebar.
 */
function ArticleReviewPanel({ articleId }: { articleId: string }) {
	const { organization, items, collections } = useKnowledgeBaseContext();
	const { view, setView, isPublished, publishing, confirmPublish } = useArticleView();
	const { run } = useViewAction();
	const draftQuery = useKbDraftQuery(organization.id, articleId);
	const article = items.find((item) => item.id === articleId) ?? null;
	if (!article) return null;
	// A title change waiting in the draft: the diff only covers the text, so say it here.
	const newTitle = isPublished ? draftQuery.data?.title : null;
	const next = isPublished ? (article.publishedVersion ?? 0) + 1 : 1;
	const visibility = getVisibilityOptions().find((option) => option.id === article.visible);
	const collection = collections.find((c) => c.id === article.collectionId);
	const back = () => setView({ kind: view.kind === "review" ? view.from : "live" });
	return (
		<div className="flex flex-col gap-2">
			<p className="p-1 text-xs text-muted-foreground">
				{isPublished ? `The highlighted changes go live as version ${next}.` : "This goes live as version 1."}
			</p>
			{newTitle && newTitle !== article.title && (
				<span className={cn(FIELD_ROW, "max-w-full")}>
					<IconPencil className="h-4 w-4 shrink-0 text-muted-foreground" />
					<span className="shrink-0 text-muted-foreground">Renamed to</span>
					<span className="truncate">{newTitle}</span>
				</span>
			)}
			<span className={FIELD_ROW}>
				{visibility?.icon}
				{visibility?.label}
				{visibility?.description && <span className="text-muted-foreground">{visibility.description}</span>}
			</span>
			<span className={FIELD_ROW}>
				<IconFolder className="h-4 w-4 text-muted-foreground" />
				{collection?.name ?? "Collection"}
			</span>
			<div className="flex items-center gap-2 border-t pt-2">
				<Button
					variant="default"
					size="sm"
					className="h-7 gap-1.5 text-xs"
					disabled={publishing}
					onClick={() => void run(confirmPublish, { kind: "live" })}
				>
					<IconRocket className="size-3.5" />
					{publishing ? "Publishing..." : `Publish version ${next}`}
				</Button>
				<Button variant="ghost" size="sm" className="h-7 text-xs" disabled={publishing} onClick={back}>
					Cancel
				</Button>
			</div>
		</div>
	);
}

/**
 * The Details tab: status, the article's fields as panel rows (visibility, collection, slug, tags), like the task and
 * release panels, then who/when. The same on Live and on the draft.
 */
function ArticleDetailsPanel({ articleId }: { articleId: string }) {
	const { organization, collections, tags, items, access, actions } = useKnowledgeBaseContext();
	const tagActions = useKbTagActions(organization.id);
	const article = items.find((item) => item.id === articleId) ?? null;
	const { editable } = useArticleEditable(article);
	const draftQuery = useKbDraftQuery(organization.id, articleId);
	if (!article) return null;

	const updatedAt = getArticleUpdatedAt(article);
	const memberUser = (id: string | null | undefined) =>
		id ? (organization.members.find((member) => member.user?.id === id)?.user ?? null) : null;
	// The draft's last editor, when the draft is what changed last (otherwise it was a detail edit).
	const draftIsLatest = !!article.draftUpdatedAt && updatedAt === article.draftUpdatedAt;
	const editedBy = draftIsLatest ? memberUser(draftQuery.data?.updatedBy) : null;
	const publishedBy = memberUser(article.publishedBy);
	const visibility = getVisibilityOptions().find((option) => option.id === article.visible);
	const collection = collections.find((c) => c.id === article.collectionId);
	// Once published, the slug and collection change what readers see straight away, so they need publish permission
	// (the server checks this too).
	const canEditLiveDetails = editable && (!article.publishedAt || access.canPublish);
	// Readers can open it: the article is live and the org shows its knowledge base publicly.
	const publicUrl =
		collection &&
		isArticleLive(article) &&
		organization.settings?.enablePublicPage &&
		organization.settings.publicKnowledgeBase
			? `https://${organization.slug}.${import.meta.env.VITE_ROOT_DOMAIN}/kb/${collection.slug}/${article.slug}`
			: null;
	const privateBlocked = !access.check({
		type: "editArticle",
		visibility: article.visible,
		collectionVisibility: article.collection?.visible ?? "public",
		nextVisibility: "private",
	}).allowed;

	return (
		<div className="flex flex-col gap-2">
			<ArticleStatusRow article={article} />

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
				<ComboBoxTrigger disabled={!canEditLiveDetails} className={FIELD_TRIGGER}>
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

			<SlugField article={article} editable={canEditLiveDetails} />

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

			{publicUrl && (
				// Same markup as the release panel's "Public page" button.
				<a href={publicUrl} className="w-fit">
					<Button
						variant="primary"
						size="sm"
						className="w-fit text-xs h-7 border border-transparent hover:border-border bg-accent text-accent-foreground hover:bg-secondary rounded-xl px-2"
					>
						<IconLink className="h-3.5 w-3.5" />
						Public page
					</Button>
				</a>
			)}

			<div className="flex flex-col gap-2 border-t pt-2">
				<MetaRow date={article.createdAt}>
					Written by <KbActorLabel actor={article.author} />
				</MetaRow>
				{updatedAt && (
					<MetaRow date={updatedAt}>
						Edited {formatDateCompact(updatedAt)}
						{editedBy && (
							<>
								{" "}
								by <KbActorLabel actor={editedBy} />
							</>
						)}
					</MetaRow>
				)}
				{article.publishedAt && (
					<MetaRow date={article.publishedAt}>
						Published {formatDateCompact(article.publishedAt)}
						{publishedBy && (
							<>
								{" "}
								by <KbActorLabel actor={publishedBy} />
							</>
						)}
					</MetaRow>
				)}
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

/** How many people's avatars the draft header shows before "+N". */
const PRESENCE_MAX_SHOWN = 3;

/** The other people who have this draft open (SAY-122), as an avatar group with their names on hover. */
function DraftPresence({ articleId }: { articleId: string }) {
	const { organization } = useKnowledgeBaseContext();
	const userIds = useKbDraftPresence(organization.id, articleId);
	const users = userIds
		.map((id) => organization.members.find((member) => member.user?.id === id)?.user)
		.filter((user) => !!user);
	if (users.length === 0) return null;
	const shown = users.slice(0, PRESENCE_MAX_SHOWN);
	const overflow = users.length - shown.length;
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<AvatarGroup className="px-1" aria-label={`Also here: ${users.map(getDisplayName).join(", ")}`}>
						{shown.map((user) => (
							<Avatar key={user.id} className="size-5">
								<AvatarImage src={user.image ? ensureCdnUrl(user.image) : ""} alt={getDisplayName(user)} />
								<AvatarFallback className="text-[8px] uppercase">
									{getInitials(getDisplayName(user))}
								</AvatarFallback>
							</Avatar>
						))}
						{overflow > 0 && <AvatarGroupCount className="size-5 text-[9px]">+{overflow}</AvatarGroupCount>}
					</AvatarGroup>
				}
			/>
			<TooltipContent>Also here: {users.map(getDisplayName).join(", ")}</TooltipContent>
		</Tooltip>
	);
}

/** The article title, shared by the draft's input and the read-only views so it doesn't jump between them. */
const TITLE_CLASS = "text-2xl leading-8 font-bold md:text-2xl md:leading-8";

/** Header buttons, matching the other page headers. `active` gets the accent fill, like the panel toggle. */
const HEADER_BUTTON = "w-fit gap-1 text-xs p-1 h-auto rounded-lg";

/**
 * One knowledge base article in the admin. Live / Draft tabs over the main area: Live is the published article,
 * read-only; Draft is the shared draft editor (SAY-122) with Publish and "Show changes" (draft against Live,
 * SAY-123). History in the right panel opens older versions here (SAY-124). The panel has Details, History and
 * Feedback tabs. Must be inside KnowledgeBaseProvider.
 */
export default function KnowledgeBaseArticlePage({ articleId }: { articleId: string }) {
	useKnowledgeBaseLiveUpdates();
	const { organization, items } = useKnowledgeBaseContext();
	const article = items.find((item) => item.id === articleId) ?? null;
	const { editable } = useArticleEditable(article);
	const isPrivate = article?.visible === "private" || article?.collection?.visible === "private";
	const draft = useKbArticleDraft({
		orgId: organization.id,
		articleId,
		editable,
		// Until the article loads, assume private so nothing is uploaded as a public file by mistake.
		mediaVisibility: !article || isPrivate ? "internal" : "public",
	});
	const { replaceWith, settle, currentContent, refresh } = draft;
	const sseClientId = useSseClientId();
	const { access } = useKnowledgeBaseContext();
	const { setArticles } = useKnowledgeBase();
	const [publishing, setPublishing] = useState(false);
	// The draft as it was when Publish was pressed, shown against Live until it's confirmed.
	const [reviewDoc, setReviewDoc] = useState<NodeJSON | null>(null);
	const isPublished = !!article?.publishedAt;

	const saveDraft = useCallback(async () => {
		if ((await settle()) !== null) return true;
		headlessToast.error({ title: "Draft not saved", description: "Check the conflict or your connection." });
		return false;
	}, [settle]);

	const startReview = useCallback(async () => {
		if (!(await saveDraft())) return false;
		setReviewDoc(currentContent());
		return true;
	}, [saveDraft, currentContent]);

	const confirmPublish = useCallback(async () => {
		if (!article) return false;
		setPublishing(true);
		const revision = await settle();
		if (revision === null) {
			setPublishing(false);
			headlessToast.error({ title: "Not published", description: "Save the draft first." });
			return false;
		}
		const result = await publishKbArticleAction(organization.id, article.id, revision, sseClientId);
		setPublishing(false);
		if (!result.success || !result.data) {
			headlessToast.error({ title: "Not published", description: result.error ?? "Try again." });
			if (result.reason === "conflict") void refresh();
			return false;
		}
		const row = result.data;
		setArticles((prev) => upsertArticles(prev, [row]));
		setReviewDoc(null);
		void refresh();
		headlessToast({ title: "Published", description: article.title || "Untitled" });
		return true;
	}, [article, settle, organization.id, sseClientId, refresh, setArticles]);

	const restoreVersion = useCallback(
		async (version: number) => {
			const result = await restoreKbArticleVersionAction(organization.id, articleId, version, sseClientId);
			if (!result.success || !result.data) {
				headlessToast.error({ title: "Couldn't restore", description: result.error ?? "Try again." });
				return false;
			}
			replaceWith(result.data);
			const row = result.data.article;
			if (row) setArticles((prev) => upsertArticles(prev, [row]));
			return true;
		},
		[organization.id, articleId, sseClientId, replaceWith, setArticles]
	);

	const hasUnpublishedEdits = !!article?.hasUnpublishedChanges || draft.status === "unsaved";
	// Only shown while saving or when something's wrong.
	const draftStatus =
		draft.status === "saved" || draft.status === "loading"
			? null
			: draft.status === "error" && draft.error
				? draft.error
				: STATUS_TEXT[draft.status];
	const actions = useMemo(
		() => ({
			restoreVersion: editable ? restoreVersion : null,
			hasUnpublishedEdits,
			isPublished,
			editable,
			canPublish: !!article && editable && access.canPublish,
			hasChanges: !isPublished || hasUnpublishedEdits,
			publishing,
			draftStatus,
			saveDraft,
			startReview,
			confirmPublish,
		}),
		[
			editable,
			restoreVersion,
			hasUnpublishedEdits,
			isPublished,
			article,
			access.canPublish,
			publishing,
			draftStatus,
			saveDraft,
			startReview,
			confirmPublish,
		]
	);

	return (
		<ArticleViewProvider articleId={articleId} actions={actions}>
			<ArticlePage articleId={articleId} article={article} draft={draft} reviewDoc={reviewDoc} />
		</ArticleViewProvider>
	);
}

function ArticlePage({
	articleId,
	article,
	draft,
	reviewDoc,
}: {
	articleId: string;
	article: ArticleItem | null;
	draft: ReturnType<typeof useKbArticleDraft>;
	reviewDoc: NodeJSON | null;
}) {
	const { organization, isLoading, access, actions } = useKnowledgeBaseContext();
	const { setArticles } = useKnowledgeBase();
	const { categories } = useLayoutOrganization();
	const { view, setView } = useArticleView();
	const navigate = useNavigate();
	const sseClientId = useSseClientId();
	const [deleteOpen, setDeleteOpen] = useState(false);
	const [confirm, setConfirm] = useState<"discard" | "unpublish" | null>(null);
	const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
	const { editable, readOnlyReason } = useArticleEditable(article);
	const titleDraft = useRef("");
	const { setValue: setMentionContext } = useStateManagement<MentionContext | null>("mentionContext", null);
	const { closePanel } = usePage();
	const panel = usePanel(ARTICLE_PANEL_ID);
	useDiscardBlankArticleOnLeave(article, titleDraft, draft.hasContent);

	// So the editor's @-mentions can list the org's members.
	useEffect(() => {
		setMentionContext({ orgId: organization.id, orgShortId: organization.shortId });
	}, [organization.id, organization.shortId, setMentionContext]);

	// Someone published or unpublished: reload the published content (the editor is left alone).
	const publishedKey = `${article?.publishedVersion}-${article?.publishedAt}`;
	const { refresh } = draft;
	useEffect(() => {
		if (publishedKey) void refresh();
	}, [publishedKey, refresh]);
	// The URL names the article's collection; if it's moved (or the link was old), show the right one.
	const { collectionId: urlCollectionId } = useParams({ strict: false });
	const collectionId = article?.collectionId;
	useEffect(() => {
		if (!collectionId || !urlCollectionId || urlCollectionId === collectionId) return;
		void navigate({
			to: "/$orgId/kb/$collectionId/$articleId",
			params: { orgId: organization.id, collectionId, articleId },
			replace: true,
		});
	}, [collectionId, urlCollectionId, navigate, organization.id, articleId]);
	// Nothing to review (reloaded, or someone else published): back to the draft.
	useEffect(() => {
		if (view.kind === "review" && !reviewDoc) setView({ kind: "draft" });
	}, [view.kind, reviewDoc, setView]);

	// Memoized: `Page` re-applies the panel config whenever this object changes, and this page re-renders on panel
	// state changes, so an inline literal would loop. Tabs, header and content are set per view below.
	const panels = useMemo(() => ({ right: { id: ARTICLE_PANEL_ID, defaultOpen: true } }), []);

	// The panel follows the view, like the public board's Peek: Details/History/Feedback tabs on Live and on the draft
	// (the page header says you're on the draft), and on the review or an old version the tabs give way to a header
	// saying where you are, with that view's actions.
	const versionNumber = view.kind === "version" ? view.version : null;
	useEffect(() => {
		if (!panel.isRegistered) return;
		const id = ARTICLE_PANEL_ID;
		if (view.kind === "live" || view.kind === "draft") {
			sidebarActions.setTabs(id, [
				{ id: "details", label: "Details", content: <ArticleDetailsPanel articleId={articleId} /> },
				{ id: "history", label: "History", content: <ArticleHistoryPanel articleId={articleId} /> },
				{ id: "feedback", label: "Feedback", content: <ArticleFeedbackPanel articleId={articleId} /> },
			]);
			sidebarActions.setPanelHeader(id, view.kind === "live" ? { actions: <ArticleEditAction /> } : {});
			return;
		}
		sidebarActions.setTabs(id, []);
		if (view.kind === "review") {
			sidebarActions.setPanelHeader(id, { icon: <ArticleReviewBack />, title: "Publish changes" });
			sidebarActions.setPanelContent(id, <ArticleReviewPanel articleId={articleId} />, "review");
		} else if (versionNumber !== null) {
			sidebarActions.setPanelHeader(id, {
				icon: <ArticleVersionBack />,
				title: `Version ${versionNumber}`,
				actions: <RestoreVersionButton version={versionNumber} />,
			});
			sidebarActions.setPanelContent(id, <ArticleHistoryPanel articleId={articleId} />, "version");
		}
	}, [panel.isRegistered, view.kind, versionNumber, articleId]);

	const upsertArticle = (row: KbAdminArticle) => setArticles((prev) => upsertArticles(prev, [row]));

	const unpublish = async () => {
		if (!article) return false;
		const result = await unpublishKbArticleAction(organization.id, article.id, sseClientId);
		if (!result.success || !result.data) {
			headlessToast.error({ title: "Couldn't unpublish", description: result.error ?? "Try again." });
			return false;
		}
		upsertArticle(result.data);
		return true;
	};

	const conflictAuthor = draft.conflict?.updatedBy
		? organization.members.find((member) => member.user?.id === draft.conflict?.updatedBy)?.user
		: null;
	const isPublished = !!article?.publishedAt;
	const canDiscard = editable && isPublished && !!draft.draft?.publishedContent && !!article?.hasUnpublishedChanges;
	const hasMenu = canDiscard || (isPublished && access.canPublish) || access.canDeleteArticles;
	const onDraft = !!article && view.kind === "draft";
	// The draft's title: a change waiting to be published, or the live one. Live and old versions show the live title.
	const draftTitle = (isPublished ? draft.draft?.title : null) ?? article?.title ?? "";
	const shownTitle = view.kind === "draft" || view.kind === "review" ? draftTitle : (article?.title ?? "");

	const header = (
		<>
			<PageHeader.Identity
				// On the draft the header turns amber and says so, so it's never mistaken for what readers see.
				className={cn(onDraft && "border-primary/30 bg-primary/5")}
				actions={
					<div className="flex items-center gap-1">
						{onDraft && <DraftPresence articleId={articleId} />}
						{onDraft && <ArticleDraftBarActions />}
						{article && hasMenu && (
							<DropdownMenu>
								<DropdownMenuTrigger
									render={
										<Button
											ref={setMenuAnchor}
											variant="primary"
											size="sm"
											aria-label="More actions"
											className={cn(HEADER_BUTTON, "bg-transparent")}
										>
											<IconDots className="size-3.5" />
										</Button>
									}
								/>
								<DropdownMenuContent align="end">
									{canDiscard && (
										<DropdownMenuItem onClick={() => setConfirm("discard")}>
											<IconArrowBackUp className="size-4" />
											Discard changes
										</DropdownMenuItem>
									)}
									{isPublished && access.canPublish && (
										<DropdownMenuItem onClick={() => setConfirm("unpublish")}>
											<IconEyeOff className="size-4" />
											Unpublish
										</DropdownMenuItem>
									)}
									{access.canDeleteArticles && (
										<DropdownMenuItem onClick={() => setDeleteOpen(true)}>
											<IconTrash className="size-4" />
											Delete
										</DropdownMenuItem>
									)}
								</DropdownMenuContent>
							</DropdownMenu>
						)}
						<DiscardDraftPopover
							open={confirm === "discard"}
							onOpenChange={(open) => setConfirm(open ? "discard" : null)}
							anchor={menuAnchor}
							onConfirm={draft.discard}
						/>
						<UnpublishArticlePopover
							open={confirm === "unpublish"}
							onOpenChange={(open) => setConfirm(open ? "unpublish" : null)}
							anchor={menuAnchor}
							onConfirm={unpublish}
						/>
						<Button
							variant="primary"
							className={cn(
								"gap-2 h-6 w-fit bg-accent border-transparent p-1",
								!panel.isOpen && "bg-transparent"
							)}
							onClick={() =>
								panel.isOpen ? closePanel(ARTICLE_PANEL_ID) : sidebarActions.setOpen(ARTICLE_PANEL_ID, true)
							}
						>
							{panel.isOpen ? <IconLayoutSidebarRightFilled /> : <IconLayoutSidebarRight />}
						</Button>
					</div>
				}
			>
				{onDraft ? (
					<span className="flex min-w-0 items-center gap-1.5 px-1 text-xs">
						<IconPencil className="size-3.5 shrink-0 text-primary" />
						<span className="shrink-0 font-medium">{editable ? "Editing draft" : "Draft"}</span>
						<span className="truncate text-muted-foreground">
							{isPublished ? "· readers still see the live version" : "· not published yet"}
						</span>
					</span>
				) : (
					<>
						<Link to="/$orgId" params={{ orgId: organization.id }}>
							<Button
								variant={"primary"}
								className="w-fit text-xs p-1 h-auto rounded-lg bg-transparent"
								size={"sm"}
							>
								<Avatar className="h-4 w-4">
									<AvatarImage
										src={organization.logo ? ensureCdnUrl(organization.logo) : ""}
										alt={organization.name}
									/>
									<AvatarFallback className="rounded-md uppercase text-xs">
										<IconUsers className="h-3 w-3" />
									</AvatarFallback>
								</Avatar>
								<span>{organization.name}</span>
							</Button>
						</Link>
						<span className="text-muted-foreground text-xs">/</span>
						<Link to="/$orgId/kb" params={{ orgId: organization.id }}>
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
								<span
									className={cn("min-w-0 truncate px-1 text-xs", !article.title && "text-muted-foreground")}
								>
									{article.title || "Untitled"}
								</span>
							</>
						)}
					</>
				)}
			</PageHeader.Identity>
		</>
	);

	return (
		<Page header={header} className="h-full" panels={panels}>
			<div className="h-full overflow-y-auto">
				{article ? (
					<SubWrapper style="compact" className="max-w-4xl gap-3">
						{readOnlyReason && <p className="text-xs text-muted-foreground">{readOnlyReason}</p>}
						{view.kind === "draft" && editable ? (
							<InlineText
								value={draftTitle}
								maxLength={300}
								disabled={false}
								allowEmpty
								placeholder="Untitled"
								autoFocus={!draftTitle}
								className={cn(
									TITLE_CLASS,
									"h-auto border-none bg-transparent px-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
								)}
								onDraftChange={(next) => {
									titleDraft.current = next;
								}}
								onSave={async (title) => {
									const ok = await actions.updateArticle(article.id, { title });
									// Published: the title waits in the draft (the server keeps it there too).
									if (ok && isPublished) {
										const next = title.trim();
										draft.setPendingTitle(next === article.title ? null : next);
									}
									return ok;
								}}
							/>
						) : (
							<div className={cn(TITLE_CLASS, "py-2", !shownTitle && "text-muted-foreground")}>
								{shownTitle || "Untitled"}
							</div>
						)}
						{view.kind === "version" ? (
							<ArticleVersionView articleId={article.id} version={view.version} />
						) : view.kind === "review" ? (
							reviewDoc && draft.draft?.publishedContent ? (
								<DiffViewer
									parentDoc={draft.draft.publishedContent as NodeJSON}
									currentDoc={reviewDoc}
									className="text-sm"
								/>
							) : reviewDoc ? (
								<Editor
									key={`review-${articleId}`}
									defaultContent={reviewDoc}
									readonly={true}
									hideBlockHandle={true}
								/>
							) : null
						) : view.kind === "live" ? (
							draft.draft?.publishedContent ? (
								<Editor
									key={`live-${articleId}-${article.publishedVersion}`}
									defaultContent={draft.draft.publishedContent as NodeJSON}
									readonly={true}
									hideBlockHandle={true}
								/>
							) : (
								<div className="h-24 animate-pulse rounded-lg bg-muted/40" />
							)
						) : (
							<>
								{draft.conflict && (
									<Alert>
										<IconAlertTriangle className="size-4" />
										<AlertTitle>
											{conflictAuthor ? conflictAuthor.displayName || conflictAuthor.name : "Someone else"}{" "}
											saved this draft while you were editing
										</AlertTitle>
										<AlertDescription className="text-xs text-muted-foreground">
											<span>
												Your changes aren't saved. Keep yours to replace theirs, or take theirs and lose
												yours.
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
							</>
						)}
					</SubWrapper>
				) : isLoading ? (
					<div className="m-6 h-24 animate-pulse rounded-lg bg-muted/40" />
				) : (
					<div className="m-6 flex flex-col items-center gap-3 rounded-lg border border-dashed p-12 text-center">
						<p className="text-sm text-muted-foreground">This article doesn't exist or was deleted.</p>
						<Link to="/$orgId/kb" params={{ orgId: organization.id }}>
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
				onDeleted={() => void navigate({ to: "/$orgId/kb", params: { orgId: organization.id } })}
			/>
		</Page>
	);
}

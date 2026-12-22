import {
	AdaptiveDialog,
	AdaptiveDialogClose,
	AdaptiveDialogContent,
	AdaptiveDialogDescription,
	AdaptiveDialogFooter,
	AdaptiveDialogHeader,
	AdaptiveDialogTitle,
} from "@repo/ui/components/adaptive-dialog";
import { Button } from "@repo/ui/components/button";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@repo/ui/components/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@repo/ui/components/select";
import { cn } from "@repo/ui/lib/utils";
import { type ReactElement, useEffect, useMemo, useState } from "react";
import { VISIBILITY_CONFIG } from "@/components/board/config/field-config";
import {
	type ArticleItem,
	articlesAffectedByCollectionVisibility,
	type KbCollection,
	type KbVisibility,
} from "./board/article-board-model";
import { useKnowledgeBaseContext } from "./knowledge-base-context";

function ArticleList({ articles }: { articles: readonly ArticleItem[] }) {
	return (
		<ul className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-lg border p-2 text-sm">
			{articles.map((article) => (
				<li key={article.id} className="truncate">
					{article.title || "Untitled"}
				</li>
			))}
		</ul>
	);
}

// ─── Collections ─────────────────────────────────────────────────────────────

/**
 * Create a collection, or edit one (`collection` set), in a small popover: name, a public/private toggle, Save.
 * Pass `trigger` to open it from a button, or `anchor` to position it against an element when it's opened from
 * elsewhere (e.g. a row menu). Changing visibility says how many published articles that shows or hides.
 */
export function CollectionPopover({
	open,
	onOpenChange,
	collection,
	trigger,
	anchor,
	align = "start",
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	collection?: KbCollection | null;
	trigger?: ReactElement;
	anchor?: Element | null;
	align?: "start" | "center" | "end";
}) {
	const { items, access, actions } = useKnowledgeBaseContext();
	const [name, setName] = useState("");
	const [visible, setVisible] = useState<KbVisibility>("public");
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		if (!open) return;
		setName(collection?.name ?? "");
		setVisible(collection?.visible ?? "public");
	}, [open, collection]);

	const affected = useMemo(
		() =>
			collection && visible !== collection.visible
				? articlesAffectedByCollectionVisibility(items, collection.id, visible)
				: [],
		[collection, visible, items]
	);

	const privateCheck = access.check(
		collection
			? { type: "editCollection", visibility: collection.visible, nextVisibility: "private" }
			: { type: "createCollection", visibility: "private" }
	);
	const privateBlocked = !privateCheck.allowed && privateCheck.reason === "privateContent" && visible !== "private";
	const nextVisibility: KbVisibility = visible === "public" ? "private" : "public";
	const visibilityConfig = VISIBILITY_CONFIG[visible];

	const submit = async () => {
		const trimmed = name.trim();
		if (!trimmed || saving) return;
		setSaving(true);
		const ok = collection
			? await actions.updateCollection(collection.id, { name: trimmed, visible })
			: !!(await actions.createCollection({ name: trimmed, visible }));
		setSaving(false);
		if (ok) onOpenChange(false);
	};

	return (
		<Popover open={open} onOpenChange={onOpenChange}>
			{trigger && <PopoverTrigger render={trigger} />}
			<PopoverContent className="w-72 p-2" align={align} anchor={trigger ? undefined : anchor}>
				<InputGroup>
					<InputGroupAddon align="inline-start">
						<InputGroupButton
							size="icon-xs"
							disabled={privateBlocked}
							title={
								privateBlocked && !privateCheck.allowed
									? privateCheck.message
									: `${visibilityConfig.label}. Click to make ${nextVisibility}`
							}
							aria-label={`Visibility: ${visibilityConfig.label}`}
							onClick={() => setVisible(nextVisibility)}
						>
							{visibilityConfig.icon("size-3.5")}
						</InputGroupButton>
					</InputGroupAddon>
					<InputGroupInput
						value={name}
						maxLength={200}
						placeholder="Collection name..."
						autoFocus
						onChange={(event) => setName(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter") void submit();
						}}
					/>
					<InputGroupAddon align="inline-end">
						<InputGroupButton variant="secondary" disabled={!name.trim() || saving} onClick={() => void submit()}>
							{saving ? "Saving..." : collection ? "Save" : "Create"}
						</InputGroupButton>
					</InputGroupAddon>
				</InputGroup>
				{affected.length > 0 && (
					<p className="px-1 pt-2 text-xs text-muted-foreground">
						{visible === "private"
							? `Hides ${affected.length} published ${affected.length === 1 ? "article" : "articles"} from your public knowledge base.`
							: `Shows ${affected.length} published ${affected.length === 1 ? "article" : "articles"} on your public knowledge base.`}
					</p>
				)}
			</PopoverContent>
		</Popover>
	);
}

/** Deleting a collection that has articles asks for them to be moved (or deleted) first. */
export function DeleteCollectionDialog({
	collection,
	onClose,
}: {
	collection: KbCollection | null;
	onClose: () => void;
}) {
	const { collections, items, actions } = useKnowledgeBaseContext();
	const [targetId, setTargetId] = useState<string>("");
	const [busy, setBusy] = useState(false);
	const articles = collection ? items.filter((item) => item.collectionId === collection.id) : [];
	const targets = collections.filter((c) => c.id !== collection?.id);

	// Reset only when another collection is opened.
	// biome-ignore lint/correctness/useExhaustiveDependencies: deliberately keyed on the collection id only
	useEffect(() => {
		setTargetId(targets[0]?.id ?? "");
	}, [collection?.id]);

	if (!collection) return null;

	const run = async (fn: () => Promise<boolean>, closeAfter: boolean) => {
		setBusy(true);
		const ok = await fn();
		setBusy(false);
		if (ok && closeAfter) onClose();
	};

	return (
		<AdaptiveDialog open onOpenChange={(open) => !open && onClose()}>
			<AdaptiveDialogContent>
				<AdaptiveDialogHeader className="bg-card">
					<AdaptiveDialogTitle>Delete {collection.name}</AdaptiveDialogTitle>
					<AdaptiveDialogDescription>
						{articles.length === 0
							? "This collection is empty. Deleting it can't be undone."
							: `This collection has ${articles.length} ${articles.length === 1 ? "article" : "articles"}. Move or delete them before deleting the collection.`}
					</AdaptiveDialogDescription>
				</AdaptiveDialogHeader>
				{articles.length > 0 && (
					<div className="flex flex-col gap-3 p-4">
						<ArticleList articles={articles} />
						{targets.length > 0 ? (
							<div className="flex items-center gap-2">
								<Select value={targetId} onValueChange={(value) => setTargetId(String(value))}>
									<SelectTrigger className="h-8 min-w-0 flex-1 text-xs">
										<SelectValue>
											{(value: string) => targets.find((c) => c.id === value)?.name ?? "Choose a collection"}
										</SelectValue>
									</SelectTrigger>
									<SelectContent>
										{targets.map((target) => (
											<SelectItem key={target.id} value={target.id} className="text-xs">
												{target.name}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
								<Button
									size="sm"
									variant="outline"
									disabled={busy || !targetId}
									onClick={() =>
										void run(() => actions.moveCollectionArticles(collection.id, targetId), false)
									}
								>
									Move all articles
								</Button>
							</div>
						) : (
							<p className="text-xs text-muted-foreground">
								There's no other collection to move them to. Create one, or delete the articles.
							</p>
						)}
					</div>
				)}
				<AdaptiveDialogFooter>
					<AdaptiveDialogClose render={<Button variant="outline" />}>Cancel</AdaptiveDialogClose>
					<Button
						variant="destructive"
						disabled={busy || articles.length > 0}
						onClick={() => void run(() => actions.deleteCollection(collection.id), true)}
					>
						Delete collection
					</Button>
				</AdaptiveDialogFooter>
			</AdaptiveDialogContent>
		</AdaptiveDialog>
	);
}

// ─── Articles ────────────────────────────────────────────────────────────────

export function DeleteArticleDialog({
	article,
	onClose,
	onDeleted,
}: {
	article: Pick<ArticleItem, "id" | "title"> | null;
	onClose: () => void;
	onDeleted?: () => void;
}) {
	const { actions } = useKnowledgeBaseContext();
	const [busy, setBusy] = useState(false);
	if (!article) return null;
	return (
		<AdaptiveDialog open onOpenChange={(open) => !open && onClose()}>
			<AdaptiveDialogContent>
				<AdaptiveDialogHeader className="bg-card">
					<AdaptiveDialogTitle>Delete {article.title || "Untitled"}</AdaptiveDialogTitle>
					<AdaptiveDialogDescription>
						The article, its draft, its version history and its feedback are deleted. This can't be undone.
					</AdaptiveDialogDescription>
				</AdaptiveDialogHeader>
				<AdaptiveDialogFooter>
					<AdaptiveDialogClose render={<Button variant="outline" />}>Cancel</AdaptiveDialogClose>
					<Button
						variant="destructive"
						disabled={busy}
						className={cn(busy && "opacity-50")}
						onClick={async () => {
							setBusy(true);
							const ok = await actions.deleteArticle(article.id);
							setBusy(false);
							if (ok) {
								onClose();
								onDeleted?.();
							}
						}}
					>
						Delete article
					</Button>
				</AdaptiveDialogFooter>
			</AdaptiveDialogContent>
		</AdaptiveDialog>
	);
}

/**
 * A confirm step for one article action, in the app's confirm-popover style (`create-label.tsx`): a short message,
 * Cancel and the action. Pass `trigger` to open it from a button, or `anchor` to position it against an element
 * when it's opened from elsewhere (a menu). Resolves true when the action worked.
 */
function KbConfirmPopover({
	open,
	onOpenChange,
	trigger,
	anchor,
	message,
	confirmLabel,
	destructive = true,
	onConfirm,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	trigger?: ReactElement;
	anchor?: Element | null;
	message: string;
	confirmLabel: string;
	destructive?: boolean;
	onConfirm: () => Promise<boolean>;
}) {
	const [busy, setBusy] = useState(false);
	return (
		<Popover open={open} onOpenChange={onOpenChange}>
			{trigger && <PopoverTrigger render={trigger} />}
			<PopoverContent
				align="end"
				anchor={trigger ? undefined : anchor}
				className="p-4 w-60 flex flex-col gap-3 bg-card border border-muted shadow-md"
			>
				<p className="text-sm text-muted-foreground">{message}</p>
				<div className="flex justify-end gap-2">
					<Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
						Cancel
					</Button>
					<Button
						variant={destructive ? "destructive" : "default"}
						size="sm"
						disabled={busy}
						className={cn(busy && "opacity-50")}
						onClick={async () => {
							setBusy(true);
							const ok = await onConfirm();
							setBusy(false);
							if (ok) onOpenChange(false);
						}}
					>
						{confirmLabel}
					</Button>
				</div>
			</PopoverContent>
		</Popover>
	);
}

type ConfirmPopoverProps = {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	trigger?: ReactElement;
	anchor?: Element | null;
	onConfirm: () => Promise<boolean>;
};

/** Confirms throwing away an article's unpublished edits (SAY-122). */
export function DiscardDraftPopover(props: ConfirmPopoverProps) {
	return (
		<KbConfirmPopover
			{...props}
			message="Go back to the published version? Everyone editing loses the unpublished changes."
			confirmLabel="Discard"
		/>
	);
}

/** Confirms taking an article off the public knowledge base (SAY-123). */
export function UnpublishArticlePopover(props: ConfirmPopoverProps) {
	return (
		<KbConfirmPopover
			{...props}
			message="Take this article off your knowledge base? The draft and its history are kept."
			confirmLabel="Unpublish"
		/>
	);
}

/** Confirms copying a published version into the draft (SAY-124). */
export function RestoreVersionPopover({
	version,
	replacesEdits,
	...props
}: ConfirmPopoverProps & { version: number; replacesEdits: boolean }) {
	return (
		<KbConfirmPopover
			{...props}
			destructive={replacesEdits}
			message={
				replacesEdits
					? `Replace the draft with version ${version}? Its unpublished changes are lost.`
					: `Replace the draft with version ${version}? Nothing goes live until you publish.`
			}
			confirmLabel="Restore"
		/>
	);
}

/** Confirms removing a reader's vote and message (SAY-128). */
export function RemoveFeedbackPopover(props: ConfirmPopoverProps) {
	return (
		<KbConfirmPopover
			{...props}
			message="Remove this vote and its message? This can't be undone."
			confirmLabel="Remove"
		/>
	);
}

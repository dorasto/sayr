import { closestCenter, DndContext, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Button } from "@repo/ui/components/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { cn } from "@repo/ui/lib/utils";
import { IconDots, IconEyeOff, IconFolder, IconPencil, IconPlus, IconTrash } from "@tabler/icons-react";
import { useMemo, useRef, useState } from "react";
import {
	reorderIds,
	useDragClickSuppression,
	useSidebarSortSensors,
} from "@/components/admin/sidebars/sortable-sidebar";
import { areFiltersEqual, DEFAULT_FILTER_STATE } from "@/components/board/core/view-config";
import type { FilterState } from "@/components/board/filter/types";
import { useBoardViewState } from "@/components/board/filter/use-board-view-state";
import { QuickFilterPanel } from "@/components/board/quick-filters/quick-filter-panel";
import type { KbCollection } from "@/components/knowledge-base/board/article-board-model";
import { useKnowledgeBaseContext } from "@/components/knowledge-base/knowledge-base-context";
import { CollectionPopover, DeleteCollectionDialog } from "@/components/knowledge-base/knowledge-base-dialogs";

/** The filter a collection row applies: collection is `id`. */
function collectionFilter(id: string): FilterState {
	return {
		operator: "AND",
		groups: [
			{
				id: "kb-collection-row",
				operator: "AND",
				conditions: [{ id: `kb-collection-${id}`, field: "collection", operator: "any", value: [id] }],
			},
		],
	};
}

function CollectionRow({
	collection,
	count,
	active,
	sortable,
	onSelect,
	onEdit,
	onDelete,
}: {
	collection: KbCollection;
	count: number;
	active: boolean;
	sortable: boolean;
	onSelect: () => void;
	/** Whether the row menu offers Edit (opens the edit popover against the row). */
	onEdit?: boolean;
	onDelete?: () => void;
}) {
	const [editing, setEditing] = useState(false);
	const rowRef = useRef<HTMLDivElement | null>(null);
	const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
		id: collection.id,
		disabled: !sortable,
	});
	const suppressDragClick = useDragClickSuppression();

	return (
		<div
			ref={(node) => {
				setNodeRef(node);
				rowRef.current = node;
			}}
			style={{ transform: CSS.Transform.toString(transform), transition }}
			className={cn("group relative", isDragging && "z-10 opacity-80")}
			{...attributes}
			{...listeners}
		>
			<button
				type="button"
				onClick={onSelect}
				{...suppressDragClick}
				className={cn(
					"flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-foreground transition-colors",
					active ? "bg-accent" : "bg-accent/40 hover:bg-accent"
				)}
			>
				<IconFolder className={cn("size-3.5 shrink-0", active ? "text-foreground" : "text-muted-foreground")} />
				<span className="min-w-0 truncate">{collection.name}</span>
				{collection.visible === "private" && (
					<Tooltip>
						<TooltipTrigger
							render={
								<span className="shrink-0 text-muted-foreground">
									<IconEyeOff className="size-3.5" />
								</span>
							}
						/>
						<TooltipContent>Private collection</TooltipContent>
					</Tooltip>
				)}
				<span
					className={cn(
						"ml-auto tabular-nums text-muted-foreground",
						(onEdit || onDelete) && "group-hover:invisible"
					)}
				>
					{count}
				</span>
			</button>
			{(onEdit || onDelete) && (
				<DropdownMenu>
					<DropdownMenuTrigger
						render={
							<Button
								variant="ghost"
								size="icon"
								className="absolute right-1 top-1/2 size-6 -translate-y-1/2 opacity-0 group-hover:opacity-100 data-popup-open:opacity-100"
								aria-label={`${collection.name} actions`}
							/>
						}
					>
						<IconDots className="size-3.5" />
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end">
						{onEdit && (
							<DropdownMenuItem onClick={() => setEditing(true)}>
								<IconPencil className="size-3.5" /> Edit
							</DropdownMenuItem>
						)}
						{onEdit && onDelete && <DropdownMenuSeparator />}
						{onDelete && (
							<DropdownMenuItem onClick={onDelete} className="text-destructive focus:text-destructive">
								<IconTrash className="size-3.5" /> Delete
							</DropdownMenuItem>
						)}
					</DropdownMenuContent>
				</DropdownMenu>
			)}
			{onEdit && (
				<CollectionPopover
					open={editing}
					onOpenChange={setEditing}
					collection={collection}
					anchor={rowRef.current}
				/>
			)}
		</div>
	);
}

/**
 * The knowledge base page's right panel: the collections (click to filter the board, drag to reorder, edit and
 * delete from the row menu, + to add), then the board's quick filters (tags, authors).
 */
export function KnowledgeBasePanelContent() {
	const { collections, articles, access, actions } = useKnowledgeBaseContext();
	const { filters, applyFilter } = useBoardViewState();
	const sensors = useSidebarSortSensors();
	const [creating, setCreating] = useState(false);
	const [deleting, setDeleting] = useState<KbCollection | null>(null);

	const counts = useMemo(() => {
		const map = new Map<string, number>();
		for (const article of articles) map.set(article.collectionId, (map.get(article.collectionId) ?? 0) + 1);
		return map;
	}, [articles]);

	const canManage = access.canManageCollections;
	const canEdit = canManage && !access.overLimit;
	const createBlockedMessage = access.createCollection.allowed ? null : access.createCollection.message;

	const handleDragEnd = (event: DragEndEvent) => {
		const ids = reorderIds(
			collections.map((c) => c.id),
			event.active.id,
			event.over?.id
		);
		if (ids) void actions.reorderCollections(ids);
	};

	return (
		<div className="flex flex-col gap-4">
			<section className="flex flex-col gap-1">
				<div className="flex items-center px-1.5 pb-1 text-[11px] text-muted-foreground">
					Collections
					{canManage && (
						<CollectionPopover
							open={creating}
							onOpenChange={setCreating}
							align="end"
							trigger={
								<Button
									variant="ghost"
									size="icon"
									className="ml-auto size-5"
									disabled={!!createBlockedMessage}
									tooltipText={createBlockedMessage ?? "New collection"}
									aria-label="New collection"
								>
									<IconPlus className="size-3.5" />
								</Button>
							}
						/>
					)}
				</div>
				{collections.length === 0 ? (
					<p className="px-1.5 text-xs text-muted-foreground">No collections yet.</p>
				) : (
					<DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
						<SortableContext items={collections.map((c) => c.id)} strategy={verticalListSortingStrategy}>
							<div className="flex flex-col gap-1">
								{collections.map((collection) => {
									const filter = collectionFilter(collection.id);
									const active = areFiltersEqual(filters, filter);
									return (
										<CollectionRow
											key={collection.id}
											collection={collection}
											count={counts.get(collection.id) ?? 0}
											active={active}
											sortable={canManage}
											onSelect={() => applyFilter(active ? DEFAULT_FILTER_STATE : filter)}
											onEdit={canEdit}
											onDelete={canManage ? () => setDeleting(collection) : undefined}
										/>
									);
								})}
							</div>
						</SortableContext>
					</DndContext>
				)}
			</section>

			<div className="mx-1.5 h-px bg-border" />
			<QuickFilterPanel />

			<DeleteCollectionDialog collection={deleting} onClose={() => setDeleting(null)} />
		</div>
	);
}

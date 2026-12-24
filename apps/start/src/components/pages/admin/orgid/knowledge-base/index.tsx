import type { schema } from "@repo/database";
import { Avatar, AvatarFallback, AvatarImage } from "@repo/ui/components/avatar";
import { Button } from "@repo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { cn } from "@repo/ui/lib/utils";
import { ensureCdnUrl } from "@repo/util";
import {
	IconBook,
	IconLayoutSidebarRight,
	IconLayoutSidebarRightFilled,
	IconLock,
	IconPlus,
	IconUsers,
} from "@tabler/icons-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { type BoardDataSource, BoardProvider } from "@/components/board/core/board-data";
import type { BoardCapabilities } from "@/components/board/core/capabilities";
import type { BoardScope } from "@/components/board/core/scope-config";
import { pageLocalGrouping } from "@/components/board/core/view-config";
import { FilterBuilder } from "@/components/board/filter/filter-builder";
import type { FilterState } from "@/components/board/filter/types";
import { useBoardViewState } from "@/components/board/filter/use-board-view-state";
import { BoardScrollArea } from "@/components/board/layout/board-scroll-area";
import { BoardViewOptions } from "@/components/board/layout/board-view-options";
import { TaskCountLabel } from "@/components/board/layout/task-count-label";
import { PageHeader } from "@/components/generic/PageHeader";
import { Page } from "@/components/generic/page";
import { PlanLimitBanner } from "@/components/generic/plan-limit-banner";
import { usePage, usePanel } from "@/components/generic/use-page";
import { ARTICLE_BOARD_ENTITY, buildCollectionGrouping } from "@/components/knowledge-base/board/article-board-entity";
import {
	ARTICLE_COLLECTION_GROUPING_ID,
	type ArticleItem,
} from "@/components/knowledge-base/board/article-board-model";
import { useKnowledgeBaseContext } from "@/components/knowledge-base/knowledge-base-context";
import { CollectionPopover } from "@/components/knowledge-base/knowledge-base-dialogs";
import { useKnowledgeBaseLiveUpdates } from "@/components/knowledge-base/use-knowledge-base";
import { sidebarActions } from "@/lib/sidebar/sidebar-store";
import { OrgSettingsLink } from "../tasks/org-tasks-panel";
import { KnowledgeBasePanelContent } from "./collections-panel";

const KB_PANEL_ID = "knowledge-base-panel";

// Drag to move an article to another collection; nothing else a task board has applies.
const KB_BOARD_CAPABILITIES: BoardCapabilities = {
	canDrag: true,
	canEditFields: false,
	canSelect: false,
	canContextMenu: false,
	canBulk: false,
	canSavedViews: false,
};
const READ_ONLY_KB_CAPABILITIES: BoardCapabilities = { ...KB_BOARD_CAPABILITIES, canDrag: false };

const NO_LABELS: readonly schema.labelType[] = [];
const NO_CATEGORIES: readonly schema.categoryType[] = [];
const NO_RELEASES: readonly schema.releaseType[] = [];

/**
 * An organization's knowledge base in the admin (SAY-120): articles on the shared board with the article entity,
 * grouped by collection, and the collections in the side panel. Must be rendered inside KnowledgeBaseProvider.
 */
export default function OrganizationKnowledgeBasePage() {
	useKnowledgeBaseLiveUpdates();
	const { organization, items, collections, access } = useKnowledgeBaseContext();

	const users = useMemo(() => organization.members.map((member) => member.user), [organization.members]);
	const data = useMemo<BoardDataSource<ArticleItem>>(
		() => ({
			items,
			labels: NO_LABELS,
			categories: NO_CATEGORIES,
			releases: NO_RELEASES,
			users,
			organizationScope: { id: organization.id, shortId: organization.shortId },
		}),
		[items, users, organization.id, organization.shortId]
	);
	// The live collection list, so empty collections still get a group to drop articles into.
	const groupings = useMemo(() => [buildCollectionGrouping(collections)], [collections]);
	const boardScope = useMemo<BoardScope>(
		() => ({
			key: `knowledge-base:${organization.id}`,
			persistence: "url",
			initial: {
				viewMode: "list",
				grouping: pageLocalGrouping(ARTICLE_COLLECTION_GROUPING_ID),
				subGrouping: "none",
				showCompletedTasks: true,
			},
		}),
		[organization.id]
	);
	const canDrag = access.canEditArticles && !access.overLimit;

	return (
		<BoardProvider
			data={data}
			entity={ARTICLE_BOARD_ENTITY}
			capabilities={canDrag ? KB_BOARD_CAPABILITIES : READ_ONLY_KB_CAPABILITIES}
			scope={boardScope}
			groupings={groupings}
		>
			<KnowledgeBaseBoardPage />
		</BoardProvider>
	);
}

/** The collection the board is filtered to, if the filter is exactly one collection (e.g. a panel row click). */
function filteredCollectionId(filters: FilterState): string | null {
	const ids = filters.groups.flatMap((group) =>
		group.conditions.flatMap((condition) =>
			condition.field === "collection" && condition.operator === "any" && Array.isArray(condition.value)
				? condition.value
				: []
		)
	);
	return ids.length === 1 ? String(ids[0]) : null;
}

/**
 * Creates a blank article and opens it; the title and the rest are filled in on the article page. It goes into the
 * collection the board is filtered to, else the first one. Starts public when you can publish (nothing is public
 * until it's published anyway), else private.
 */
function NewArticleButton() {
	const { organization, collections, access, actions } = useKnowledgeBaseContext();
	const { filters } = useBoardViewState();
	const navigate = useNavigate();
	const [creating, setCreating] = useState(false);
	if (!access.canEditArticles) return null;

	const onClick = async () => {
		const filtered = filteredCollectionId(filters);
		const collectionId = collections.find((c) => c.id === filtered)?.id ?? collections[0]?.id;
		if (!collectionId || creating) return;
		setCreating(true);
		const created = await actions.createArticle({
			collectionId,
			visible: access.canPublish ? "public" : "private",
		});
		setCreating(false);
		if (created) {
			void navigate({
				to: "/$orgId/kb/$collectionId/$articleId",
				params: { orgId: organization.id, collectionId: created.collectionId, articleId: created.id },
			});
		}
	};

	const blocked = !access.createArticle.allowed
		? access.createArticle.message
		: collections.length === 0
			? "Create a collection first."
			: null;
	if (!blocked) {
		return (
			<Button
				variant={"primary"}
				className="w-fit text-xs p-1 h-8 rounded-lg bg-transparent"
				size={"sm"}
				disabled={creating}
				onClick={() => void onClick()}
			>
				<IconPlus className="size-4" />
				New article
			</Button>
		);
	}
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<Button variant="primary" size="sm" className="gap-2 opacity-50 cursor-not-allowed h-8!" disabled />
				}
			>
				<IconLock className="size-4" />
				New article
			</TooltipTrigger>
			<TooltipContent>{blocked}</TooltipContent>
		</Tooltip>
	);
}

function OrgAvatar({ className }: { className?: string }) {
	const { organization } = useKnowledgeBaseContext();
	return (
		<Avatar className={cn("h-4 w-4", className)}>
			<AvatarImage src={organization.logo ? ensureCdnUrl(organization.logo) : ""} alt={organization.name} />
			<AvatarFallback className="rounded-md uppercase text-xs">
				<IconUsers className="h-3 w-3" />
			</AvatarFallback>
		</Avatar>
	);
}

/** The page chrome + board; inside the provider because the toolbar/panel read the board's state. */
function KnowledgeBaseBoardPage() {
	const { organization, collections, isLoading, isError, retry, access } = useKnowledgeBaseContext();
	const [createCollectionOpen, setCreateCollectionOpen] = useState(false);
	const { setPanelContent, closePanel } = usePage();
	const panel = usePanel(KB_PANEL_ID);

	useEffect(() => {
		if (!panel.isRegistered) return;
		setPanelContent(KB_PANEL_ID, <KnowledgeBasePanelContent />);
	}, [panel.isRegistered, setPanelContent]);

	const header = (
		<>
			<PageHeader.Identity
				actions={
					<div className="flex items-center gap-2">
						<NewArticleButton />
						<Button
							type="button"
							variant="accent"
							title={panel.isOpen ? "Close side panel" : "Open side panel"}
							className={cn(
								"gap-2 h-6 w-fit bg-accent border-transparent p-1",
								!panel.isOpen && "bg-transparent"
							)}
							onClick={() =>
								panel.isOpen ? closePanel(KB_PANEL_ID) : sidebarActions.setOpen(KB_PANEL_ID, true)
							}
						>
							{panel.isOpen ? <IconLayoutSidebarRightFilled /> : <IconLayoutSidebarRight />}
						</Button>
					</div>
				}
			>
				<Link to="/$orgId" params={{ orgId: organization.id }}>
					<Button variant={"primary"} className="w-fit text-xs p-1 h-auto rounded-lg bg-transparent" size={"sm"}>
						<OrgAvatar />
						<span>{organization.name}</span>
					</Button>
				</Link>
				<span className="text-muted-foreground text-xs">/</span>
				<Button
					variant={"primary"}
					className="w-fit text-xs p-1 h-auto rounded-lg bg-transparent gap-1"
					size={"sm"}
				>
					<IconBook className="size-3.5 text-muted-foreground" />
					<span>Knowledge base</span>
				</Button>
			</PageHeader.Identity>
			<PageHeader.Toolbar
				className="border-b-0"
				left={<TaskCountLabel />}
				right={
					<>
						<FilterBuilder />
						<BoardViewOptions />
					</>
				}
			/>
		</>
	);

	let body: React.ReactNode;
	if (isLoading) {
		body = <div className="m-4 h-24 animate-pulse rounded-lg bg-muted/40" />;
	} else if (isError) {
		body = (
			<div className="m-4 flex flex-col items-center gap-3 rounded-lg border border-dashed p-12 text-center">
				<p className="text-sm text-muted-foreground">Couldn't load the knowledge base.</p>
				<Button size="sm" variant="outline" onClick={() => void retry()}>
					Try again
				</Button>
			</div>
		);
	} else if (collections.length === 0) {
		body = (
			<div className="flex flex-col items-center justify-center p-12 text-center border rounded-lg border-dashed bg-muted/20 m-4">
				<IconBook className="size-12 text-muted-foreground mb-4" />
				<p className="text-lg font-semibold mb-2">No collections yet</p>
				<p className="text-sm text-muted-foreground mb-4 max-w-md">
					Collections group your help articles. Create one, then add articles to it.
				</p>
				{access.canManageCollections && access.createCollection.allowed && (
					<CollectionPopover
						open={createCollectionOpen}
						onOpenChange={setCreateCollectionOpen}
						align="center"
						trigger={
							<Button variant="default" size="sm" className="gap-2">
								<IconPlus className="size-4" />
								Create a collection
							</Button>
						}
					/>
				)}
			</div>
		);
	} else {
		body = <BoardScrollArea />;
	}

	return (
		<Page
			header={header}
			panels={{
				right: {
					id: KB_PANEL_ID,
					header: {
						icon: <OrgAvatar className="shrink-0" />,
						title: organization.name,
						actions: <OrgSettingsLink organizationId={organization.id} />,
						showClose: false,
					},
					defaultOpen: true,
				},
			}}
			className="h-full"
		>
			<div className="h-full flex flex-col contain-[paint]">
				{access.overLimit && access.overLimitMessage && (
					<div className="px-4 pt-3 shrink-0">
						<PlanLimitBanner title="Knowledge base is read-only" description={access.overLimitMessage} />
					</div>
				)}
				{body}
			</div>
		</Page>
	);
}

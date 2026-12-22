import type { schema } from "@repo/database";
import {
	IconCalendar,
	IconEye,
	IconFolder,
	IconListDetails,
	IconTag,
	IconTextSize,
	IconUser,
} from "@tabler/icons-react";
import { useEffect, useRef } from "react";
import { VISIBILITY_CONFIG } from "@/components/board/config/field-config";
import type { BoardGroupingDefinition } from "@/components/board/config/grouping-registry";
import { bucketByValue, NONE_COLUMN_ID, NONE_GROUPING_ID } from "@/components/board/config/grouping-registry";
import type { BoardEntity, BoardEntityDropExecutorProps } from "@/components/board/core/entity";
import { pageLocalGrouping } from "@/components/board/core/view-config";
import type { BoardSortFieldOption } from "@/components/board/filter/sort-config";
import type { FilterFieldConfig, FilterOption } from "@/components/board/filter/types";
import { KANBAN_VIEW, LIST_VIEW } from "@/components/board/views/view-registry";
import type { BoardViewDefinition } from "@/components/board/views/view-registry-model";
import { useKnowledgeBaseContext } from "../knowledge-base-context";
import {
	ARTICLE_COLLECTION_GROUPING_ID,
	ARTICLE_STATUS_GROUPING_ID,
	ARTICLE_STATUS_ORDER,
	type ArticleItem,
	extractArticleFieldValue,
	getArticleStatus,
	type KbCollection,
	resolveArticleDrop,
	sortArticles,
} from "./article-board-model";
import { ARTICLE_STATUS_CONFIG, ArticleBoardCard, ArticleBoardRow } from "./article-board-row";

// The board's third entity (after tasks and releases): an org's knowledge base articles (SAY-120). Grouped by
// collection by default; dragging an article onto another collection's group moves it there.

export const ARTICLE_ENTITY_ID = "article";

// --- Groupings ------------------------------------------------------------------------------------

const articleStatusGrouping: BoardGroupingDefinition<ArticleItem> = {
	id: ARTICLE_STATUS_GROUPING_ID,
	label: "Status",
	icon: <IconListDetails className="h-4 w-4" />,
	persistable: true,
	keepEmptyColumns: true,
	group: (items) =>
		bucketByValue(items, ARTICLE_STATUS_ORDER, getArticleStatus).map(({ id, items: bucket }) => ({
			id,
			label: ARTICLE_STATUS_CONFIG[id].label,
			items: bucket,
			icon: ARTICLE_STATUS_CONFIG[id].icon("h-3.5 w-3.5"),
			toneClassName: id === "published" ? "bg-success/5" : "bg-muted",
		})),
};

/**
 * Grouping by collection, in collection order. Built from the collection list so empty collections still get a
 * group (somewhere to drop articles); the page passes one built from the live list through the provider's
 * `groupings`. The entity's own copy, with no list, groups by the collections the articles reference.
 */
export function buildCollectionGrouping(
	collections: readonly KbCollection[] | null
): BoardGroupingDefinition<ArticleItem> {
	return {
		id: ARTICLE_COLLECTION_GROUPING_ID,
		label: "Collection",
		icon: <IconFolder className="h-4 w-4" />,
		persistable: false,
		keepEmptyColumns: true,
		canSubGroup: false,
		group: (items) => {
			const list =
				collections ??
				[
					...new Map(
						items.flatMap((item) => (item.collection ? [[item.collection.id, item.collection]] : []))
					).values(),
				].sort((a, b) => a.position - b.position);
			return bucketByValue(
				items,
				list.map((c) => c.id),
				(item) => item.collectionId
			).map(({ id, items: bucket }) => {
				const collection = list.find((c) => c.id === id);
				return {
					id,
					label: collection?.name ?? "Collection",
					items: bucket,
					icon:
						collection?.visible === "private" ? (
							VISIBILITY_CONFIG.private.icon("h-3.5 w-3.5 text-muted-foreground")
						) : (
							<IconFolder className="h-3.5 w-3.5 text-muted-foreground" />
						),
					toneClassName: "bg-muted/50",
				};
			});
		},
		getDropPatch: (item, columnId) =>
			columnId && columnId !== item.collectionId ? { collectionId: columnId } : null,
	};
}

const articleNoneGrouping: BoardGroupingDefinition<ArticleItem> = {
	id: NONE_GROUPING_ID,
	label: "None",
	icon: <IconListDetails className="h-4 w-4" />,
	persistable: false,
	canSubGroup: false,
	group: (items) => [{ id: NONE_COLUMN_ID, label: "All", items: [...items] }],
};

// --- Filters --------------------------------------------------------------------------------------

function matches(label: string, subSearch: string) {
	return label.toLowerCase().includes(subSearch.toLowerCase());
}

function userOptions(articles: readonly ArticleItem[], users: readonly schema.UserSummary[], subSearch: string) {
	const ids = new Set(articles.map((a) => a.authorId).filter((id): id is string => !!id));
	return users
		.filter((user) => ids.has(user.id) && matches(user.name ?? "", subSearch))
		.map((user): FilterOption => ({ value: user.id, label: user.name || "Unknown User", image: user.image || "" }));
}

const ARTICLE_FILTER_FIELDS: readonly FilterFieldConfig<ArticleItem>[] = [
	{
		field: "collection",
		label: "Collection",
		icon: <IconFolder className="w-4 h-4" />,
		operators: ["any", "none"],
		filterDefault: "any",
		multi: true,
		getOptions: (articles, _labels, _users, subSearch) => {
			const seen = new Map<string, string>();
			for (const article of articles)
				if (article.collection) seen.set(article.collection.id, article.collection.name);
			return [...seen].filter(([, name]) => matches(name, subSearch)).map(([value, label]) => ({ value, label }));
		},
	},
	{
		field: "status",
		label: "Status",
		icon: <IconListDetails className="w-4 h-4" />,
		operators: ["any", "none"],
		filterDefault: "any",
		multi: true,
		getOptions: (_articles, _labels, _users, subSearch) =>
			ARTICLE_STATUS_ORDER.filter((status) => matches(ARTICLE_STATUS_CONFIG[status].label, subSearch)).map(
				(status) => ({
					value: status,
					label: ARTICLE_STATUS_CONFIG[status].label,
					color: ARTICLE_STATUS_CONFIG[status].color,
					icon: ARTICLE_STATUS_CONFIG[status].icon("w-3 h-3"),
				})
			),
	},
	{
		field: "tag",
		label: "Tag",
		icon: <IconTag className="w-4 h-4" />,
		operators: ["any", "all", "none", "empty", "not_empty"],
		filterDefault: "any",
		multi: true,
		empty: "No tags",
		getOptions: (articles, _labels, _users, subSearch) => {
			const seen = new Map<string, { name: string; color: string | null }>();
			for (const article of articles) for (const tag of article.tags) seen.set(tag.id, tag);
			return [...seen]
				.filter(([, tag]) => matches(tag.name, subSearch))
				.map(([value, tag]) => ({ value, label: tag.name, color: tag.color ?? undefined }));
		},
	},
	{
		field: "visibility",
		label: "Visibility",
		icon: <IconEye className="w-4 h-4" />,
		operators: ["any", "none"],
		filterDefault: "any",
		multi: true,
		getOptions: (_articles, _labels, _users, subSearch) =>
			(["public", "private"] as const)
				.filter((visibility) => matches(VISIBILITY_CONFIG[visibility].label, subSearch))
				.map((visibility) => ({
					value: visibility,
					label: VISIBILITY_CONFIG[visibility].label,
					icon: VISIBILITY_CONFIG[visibility].icon("w-3 h-3"),
				})),
	},
	{
		field: "author",
		label: "Author",
		icon: <IconUser className="w-4 h-4" />,
		operators: ["any", "none"],
		filterDefault: "any",
		multi: true,
		getOptions: (articles, _labels, users, subSearch) => userOptions(articles, users, subSearch),
	},
	{
		field: "updated_at",
		label: "Updated",
		icon: <IconCalendar className="w-4 h-4" />,
		operators: ["before", "after", "between"],
		filterDefault: "between",
		date: true,
	},
	{
		field: "title",
		label: "Title",
		icon: <IconTextSize className="w-4 h-4" />,
		operators: ["contains", "not_contains"],
		filterDefault: "contains",
	},
];

const ARTICLE_SORT_FIELDS: readonly BoardSortFieldOption[] = [
	{ id: "updatedAt", label: "Last updated" },
	{ id: "publishedAt", label: "Published date" },
	{ id: "title", label: "Title" },
];

// --- Views / drop ---------------------------------------------------------------------------------

const ARTICLE_LIST_VIEW: BoardViewDefinition<ArticleItem> = {
	...LIST_VIEW,
	supports: { ...LIST_VIEW.supports, subGrouping: false, subtasks: "flat" },
};

const ARTICLE_KANBAN_VIEW: BoardViewDefinition<ArticleItem> = {
	...KANBAN_VIEW,
	supports: { ...KANBAN_VIEW.supports, subGrouping: false },
};

/** Moves a dropped article to the collection it was dropped on (the server re-checks permission and plan). */
function ArticleDropExecutor({ mutation, onHandled }: BoardEntityDropExecutorProps<ArticleItem>) {
	const { actions, access } = useKnowledgeBaseContext();
	const latest = useRef({ actions, access });
	latest.current = { actions, access };

	useEffect(() => {
		const patch = resolveArticleDrop(mutation);
		const { actions: run, access: can } = latest.current;
		if (patch && can.canEditArticles && !can.overLimit) void run.updateArticle(mutation.item.id, patch);
		onHandled();
	}, [mutation, onHandled]);

	return null;
}

export const ARTICLE_BOARD_ENTITY: BoardEntity<ArticleItem> = {
	id: ARTICLE_ENTITY_ID,
	noun: { singular: "article", plural: "articles" },
	groupings: [buildCollectionGrouping(null), articleStatusGrouping, articleNoneGrouping],
	groupingMenu: [
		pageLocalGrouping(ARTICLE_COLLECTION_GROUPING_ID),
		ARTICLE_STATUS_GROUPING_ID,
		pageLocalGrouping(NONE_GROUPING_ID),
	],
	filterFields: ARTICLE_FILTER_FIELDS,
	quickFilterFields: ["collection", "tag", "author"],
	extractFilterValue: extractArticleFieldValue,
	sortFields: ARTICLE_SORT_FIELDS,
	sort: sortArticles,
	// Nothing is "completed"; the toggle is hidden by having nothing to hide.
	isCompleted: () => false,
	completedToggleLabel: "Show all articles",
	views: [ARTICLE_LIST_VIEW, ARTICLE_KANBAN_VIEW],
	Row: ArticleBoardRow,
	Card: ArticleBoardCard,
	DropExecutor: ArticleDropExecutor,
};

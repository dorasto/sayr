import type { schema } from "@repo/database";
import type { ReactNode } from "react";
import type { BoardItem, TaskItem } from "../core/board-item";
import type { PersistedViewMode } from "../core/view-config";
import type { BoardSortField, TaskSortDirection } from "./sort-config";

// Board's filter/grouping type system. Includes "org" since a cross-org
// board filters/groups across every org the user belongs to.

export type TaskGroupingId = "status" | "assignee" | "priority" | "category" | "release" | "org";

export interface TaskGroup {
	id: string;
	key: string;
	label: string;
	count: number;
	tasks: schema.TaskWithLabels[];
	icon?: ReactNode;
	description?: string;
	accentClassName?: string;
	metadata?: Record<string, unknown>;
}

export interface TaskGroupingContext {
	tasks: schema.TaskWithLabels[];
	availableUsers: schema.userType[];
	showCompletedTasks: boolean;
	categories: schema.categoryType[];
	releases: schema.releaseType[];
}

export interface TaskGroupingDefinition {
	id: TaskGroupingId;
	label: string;
	description?: string;
	icon: ReactNode;
	group: (context: TaskGroupingContext) => TaskGroup[];
}

export interface TaskViewState {
	grouping: TaskGroupingId;
	subGrouping?: TaskGroupingId | "none";
	showCompletedTasks: boolean;
	viewMode: PersistedViewMode;
	/**
	 * Undefined/"none" means no explicit sort — items stay in fetch order. Any entity's sort field (a release
	 * board sorts by target date); only task fields are ever written into a saved view (`mapStateToViewConfig`).
	 */
	sortBy?: BoardSortField | "none";
	sortDirection?: TaskSortDirection;
}

/** The board's whole URL/persisted view state: what's filtered plus how it's displayed. */
export interface TaskViewCombinedState {
	filters: FilterState;
	viewConfig: TaskViewState;
}

export const DEFAULT_TASK_VIEW_STATE: TaskViewState = {
	grouping: "status",
	subGrouping: "none",
	showCompletedTasks: false,
	viewMode: "list",
	// Most-voted first by default (SAY-107). Saved views keep the sort they were saved with.
	sortBy: "voteCount",
	sortDirection: "desc",
};

export type FilterOperator =
	| "any" // overlap (selected ∩ field != ∅)
	| "all" // selected ⊆ field
	| "none" // disjoint
	| "exact" // sets identical
	| "contains" // text substring
	| "not_contains" // text substring negation
	| "before"
	| "after"
	| "between"
	| "empty"
	| "not_empty";

export type FilterField =
	| "status"
	| "priority"
	| "assignee"
	| "label"
	| "creator"
	| "created_at"
	| "updated_at"
	| "title"
	| "category"
	| "release"
	| "org"
	// Release-entity fields (see components/releases/board/release-board-entity.tsx).
	| "lead"
	| "target_date"
	| "released_at"
	// Knowledge base article fields (see components/knowledge-base/board/article-board-entity.tsx).
	| "collection"
	| "tag"
	| "visibility"
	| "author";

export interface DateRangeValue {
	start: string;
	end: string;
}

export type FilterValue = string | string[] | DateRangeValue | null;

export interface FilterCondition {
	id: string;
	field: FilterField;
	operator: FilterOperator;
	value: FilterValue;
	label?: string; // Display label for the filter
}

export interface FilterGroup {
	id: string;
	conditions: FilterCondition[];
	operator: "AND" | "OR";
}

export interface FilterState {
	groups: FilterGroup[];
	operator: "AND" | "OR"; // Between groups
}

export interface FilterOption {
	value: string;
	label: string;
	icon?: ReactNode;
	color?: string;
	description?: string;
	image?: string;
	/** Set when this option's name is unique to exactly one org — shown as a trailing badge. */
	orgName?: string;
	/** Set when 2+ orgs share this name — selecting the option toggles all of these ids as one unit. */
	mergedValues?: string[];
	/** Set only for label options — drives the LabelBadge lock icon when private. */
	visible?: schema.labelType["visible"];
}

/** One filterable field. `T` is the entity whose items `getOptions` derives values from (tasks by default). */
export interface FilterFieldConfig<T extends BoardItem = TaskItem> {
	field: FilterField;
	label: string;
	icon?: ReactNode;
	operators: FilterOperator[]; // Allowed operators
	filterDefault: FilterOperator; // Default operator when user adds a condition
	multi?: boolean; // If true, value may become string[] for (any, all, none, exact)
	/** A date field: the filter builder renders a date (before/after) or date-range (between) control. */
	date?: boolean;
	/** False = evaluated (URL/saved views may carry it) but not offered by the filter builder's "Add filter". */
	addable?: boolean;
	empty?: string; // Human label for empty option
	// UserSummary (id/name/image), not the full userType — the board never
	// loads full user records (no email etc.), only whatever's embedded on
	// already-loaded tasks (assignees/createdBy).
	getOptions?: (
		items: readonly T[],
		labels: readonly schema.labelType[],
		users: readonly schema.UserSummary[],
		subSearch: string,
		categories: readonly schema.categoryType[],
		releases: readonly schema.releaseType[]
	) => FilterOption[];
	renderValue?: (condition: FilterCondition) => ReactNode;
}

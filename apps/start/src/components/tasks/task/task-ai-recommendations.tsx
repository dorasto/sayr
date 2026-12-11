import type { schema } from "@repo/database";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@repo/ui/components/collapsible";
import { headlessToast } from "@repo/ui/components/headless-toast";
import StatusIcon from "@repo/ui/components/icons/status";
import { Spinner } from "@repo/ui/components/spinner";
import { useStateManagement } from "@repo/ui/hooks/useStateManagement.ts";
import { formatTaskKey, resolveOrgAiStatus } from "@repo/util";
import {
	IconAlertSquareFilled,
	IconArrowUpRight,
	IconCategory,
	IconChevronRight,
	IconCircleFilled,
	IconCopy,
	IconLink,
	IconLockFilled,
	IconRefresh,
	IconRocket,
	IconSparkles,
	IconUser,
	IconX,
} from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { useLayoutData } from "@/components/admin/shell/context";
import { getAssigneeBulkUpdatePayload } from "@/components/tasks/actions/assignees";
import { getCategoryUpdatePayload } from "@/components/tasks/actions/category";
import { getLabelBulkUpdatePayload } from "@/components/tasks/actions/labels";
import { getPriorityUpdatePayload } from "@/components/tasks/actions/priority";
import { getReleaseUpdatePayload } from "@/components/tasks/actions/release";
import { getStatusUpdatePayload } from "@/components/tasks/actions/status";
import { useTaskFieldAction } from "@/components/tasks/actions/use-task-field-action";
import { statusConfig as sharedStatusConfig } from "@/components/tasks/shared/config";
import {
	getTaskRecommendations,
	type RecommendationsResult,
	type RecommendedRelation,
	type RecommendedStatus,
} from "@/lib/fetches/ai";
import { createTaskRelationAction } from "@/lib/fetches/task";
import { ContextSection } from "./task-context-banner";

const RELATION_ICONS: Record<RecommendedRelation["type"], React.ReactNode> = {
	blocking: <IconArrowUpRight className="size-3.5 text-destructive shrink-0" />,
	related: <IconLink className="size-3.5 text-muted-foreground shrink-0" />,
	duplicate: <IconCopy className="size-3.5 text-muted-foreground shrink-0" />,
};

/** Natural-language verb phrases used in toast copy, e.g. "Blocking SAY-19". */
const RELATION_TOAST_LABELS: Record<RecommendedRelation["type"], string> = {
	blocking: "Blocking",
	related: "Related to",
	duplicate: "Dupe of",
};

/** Group headings for relation suggestions, split into their own rows below. */
const RELATION_GROUP_LABELS: Record<RecommendedRelation["type"], string> = {
	blocking: "Blocking",
	related: "Related",
	duplicate: "Duplicates",
};

interface SuggestionChipProps {
	icon?: React.ReactNode;
	/**
	 * Optional short, secondary bit of context shown before `label` in a
	 * visually distinct style (monospace, muted) — e.g. a task key like
	 * "SAY-19" ahead of the task's title. Purely cosmetic separation, not a
	 * semantic difference from `label`.
	 */
	meta?: string;
	label: string;
	/** Optional hover tooltip — e.g. the concrete signal behind a status suggestion ("Jane linked branch feature/foo"). */
	title?: string;
	onApply: () => void;
	onDismiss: () => void;
}

/** One reusable clickable chip shared by every recommendation kind — click the body to apply, the "x" to dismiss without applying. */
function SuggestionChip({ icon, meta, label, title, onApply, onDismiss }: SuggestionChipProps) {
	return (
		<Badge
			variant="secondary"
			title={title}
			className="flex items-center gap-1.5 bg-accent text-xs h-auto border border-dashed border-border rounded-2xl pl-2 pr-1 py-1 max-w-64"
		>
			<button type="button" onClick={onApply} className="flex items-center gap-1.5 min-w-0 cursor-pointer">
				{icon}
				<span className="truncate">
					{meta && <span className="font-mono text-[10px] text-muted-foreground mr-1.5">{meta}</span>}
					{label}
				</span>
			</button>
			<button
				type="button"
				onClick={onDismiss}
				className="rounded-sm hover:bg-muted p-0.5 shrink-0"
				aria-label="Dismiss suggestion"
			>
				<IconX size={12} />
			</button>
		</Badge>
	);
}

/**
 * Drops suggestions the task already satisfies. Suggestions are fetched once
 * when the task opens, so a value set by hand afterwards would otherwise still
 * be offered.
 */
function withoutCurrentValues(
	result: RecommendationsResult | null,
	task: schema.TaskWithLabels
): RecommendationsResult | null {
	if (!result) return null;
	const labelIds = new Set((task.labels ?? []).map((l) => l.id));
	const assigneeIds = new Set((task.assignees ?? []).map((a) => a.id));
	const relatedIds = new Set((task.relations ?? []).map((r) => r.task?.id));
	return {
		...result,
		labelIds: result.labelIds.filter((id) => !labelIds.has(id)),
		assigneeIds: result.assigneeIds.filter((id) => !assigneeIds.has(id)),
		priority: task.priority === "none" ? result.priority : null,
		categoryId: task.category ? null : result.categoryId,
		releaseId: task.releaseId ? null : result.releaseId,
		relations: result.relations.filter((r) => !relatedIds.has(r.taskId)),
		status: result.status?.value === task.status ? null : result.status,
	};
}

interface UseAiRecommendationsProps {
	task: schema.TaskWithLabels;
	orgId: string;
	availableLabels: schema.labelType[];
	availableUsers: schema.userType[];
	categories: schema.categoryType[];
	releases: schema.releaseType[];
	tasks: schema.TaskWithLabels[];
	setTasks: (newValue: schema.TaskWithLabels[]) => void;
	setSelectedTask: (newValue: schema.TaskWithLabels | null) => void;
}

/**
 * Drives the "Recommendations" feature across every kind it can surface —
 * labels, assignees, priority, category, release, and task relations.
 * Applying any suggestion goes through the same mutations the manual
 * pickers use (`getLabelBulkUpdatePayload`, `getPriorityUpdatePayload`,
 * etc., or `createTaskRelationAction` for relations) via the shared
 * `useTaskFieldAction` executor, then removes it from the local suggestion
 * list — no automatic refetch, matching how the labels-only version worked.
 *
 * Which kinds actually come back is entirely server-decided (per-kind
 * `OrgAiSettings.featureToggles`, checked in `recommendations.ts` — a
 * disabled kind just never appears in the response, same shape as "AI
 * legitimately found nothing"), so this hook doesn't duplicate that gating;
 * it only checks the shared org-level gates (AI enabled, plan, disabled,
 * rate-limited) to decide whether to call the endpoint at all.
 */
export function useAiRecommendations({
	task,
	orgId,
	availableLabels,
	availableUsers,
	categories,
	releases,
	tasks,
	setTasks,
	setSelectedTask,
}: UseAiRecommendationsProps) {
	const { aiEnabled, organizations } = useLayoutData();
	const { value: sseClientId } = useStateManagement<string>("sse-clientId", "");
	const { execute } = useTaskFieldAction(task, tasks, setSelectedTask, setTasks, sseClientId);

	const [fetchedResult, setResult] = useState<RecommendationsResult | null>(null);
	const result = withoutCurrentValues(fetchedResult, task);
	const [loading, setLoading] = useState(false);
	const [promptDebug, setPromptDebug] = useState<{
		systemPrompt: string;
		userPrompt: string;
	} | null>(null);
	const requestIdRef = useRef(0);

	const org = organizations.find((o) => o.id === orgId);
	const editionRaw = import.meta.env.VITE_SAYR_EDITION as string | undefined;
	const isOrgOnCloud = editionRaw === "cloud";
	const isOrgPro = org?.plan === "pro";
	const { aiDisabled, aiRateLimited } = resolveOrgAiStatus(org?.settings);
	const recommendationsAvailable = aiEnabled && !(isOrgOnCloud && !isOrgPro) && !aiDisabled && !aiRateLimited;

	const fetchRecommendations = (forceRefresh: boolean) => {
		const myRequestId = ++requestIdRef.current;
		setLoading(true);
		if (forceRefresh) setPromptDebug(null);

		getTaskRecommendations(task.id, orgId, forceRefresh).then((res) => {
			if (requestIdRef.current !== myRequestId) return;
			setLoading(false);

			if (!res.success) {
				if (forceRefresh) {
					headlessToast.error({
						title: "Couldn't generate recommendations",
						description: res.error,
					});
				}
				return;
			}

			setResult(res.data);
			if (res.data.systemPrompt && res.data.userPrompt) {
				setPromptDebug({
					systemPrompt: res.data.systemPrompt,
					userPrompt: res.data.userPrompt,
				});
			}

			const hasAny =
				res.data.labelIds.length > 0 ||
				res.data.assigneeIds.length > 0 ||
				res.data.priority ||
				res.data.categoryId ||
				res.data.releaseId ||
				res.data.relations.length > 0 ||
				res.data.status;

			if (forceRefresh && !hasAny) {
				headlessToast.info({
					title: "No recommendations",
					description: res.data.reasoning || "AI didn't find anything to suggest for this task.",
				});
			}
		});
	};

	// Auto-load on mount / task change — see recommendations.ts's Redis cache
	// for why this is cheap on repeat views. Deliberately re-runs only on
	// task/org identity change, not on every render `fetchRecommendations` is
	// recreated — including it would re-trigger on every keystroke elsewhere
	// in the task, defeating the "auto-load once" point of this effect.
	// biome-ignore lint/correctness/useExhaustiveDependencies: intentionally scoped to task/org identity, not fetchRecommendations — see comment above.
	useEffect(() => {
		setResult(null);
		setPromptDebug(null);
		if (recommendationsAvailable) {
			fetchRecommendations(false);
		}
	}, [task.id, orgId, recommendationsAvailable]);

	const applyLabel = (labelId: string) => {
		const currentIds = (task.labels ?? []).map((l) => l.id);
		execute(getLabelBulkUpdatePayload(task, [...currentIds, labelId], availableLabels, sseClientId));
		setResult(
			(prev) =>
				prev && {
					...prev,
					labelIds: prev.labelIds.filter((id) => id !== labelId),
				}
		);
	};
	const dismissLabel = (labelId: string) =>
		setResult(
			(prev) =>
				prev && {
					...prev,
					labelIds: prev.labelIds.filter((id) => id !== labelId),
				}
		);

	const applyAssignee = (userId: string) => {
		const currentIds = (task.assignees ?? []).map((a) => a.id);
		execute(getAssigneeBulkUpdatePayload(task, [...currentIds, userId], availableUsers, sseClientId));
		setResult(
			(prev) =>
				prev && {
					...prev,
					assigneeIds: prev.assigneeIds.filter((id) => id !== userId),
				}
		);
	};
	const dismissAssignee = (userId: string) =>
		setResult(
			(prev) =>
				prev && {
					...prev,
					assigneeIds: prev.assigneeIds.filter((id) => id !== userId),
				}
		);

	const applyPriority = () => {
		if (!result?.priority) return;
		execute(getPriorityUpdatePayload(task, result.priority));
		setResult((prev) => prev && { ...prev, priority: null });
	};
	const dismissPriority = () => setResult((prev) => prev && { ...prev, priority: null });

	const applyCategory = () => {
		if (!result?.categoryId) return;
		execute(getCategoryUpdatePayload(task, result.categoryId, categories));
		setResult((prev) => prev && { ...prev, categoryId: null });
	};
	const dismissCategory = () => setResult((prev) => prev && { ...prev, categoryId: null });

	const applyRelease = () => {
		if (!result?.releaseId) return;
		execute(getReleaseUpdatePayload(task, result.releaseId, releases));
		setResult((prev) => prev && { ...prev, releaseId: null });
	};
	const dismissRelease = () => setResult((prev) => prev && { ...prev, releaseId: null });

	const applyRelation = (relation: RecommendedRelation) => {
		execute({
			kind: "relation",
			actionId: `add-relation-${relation.taskId}`,
			apiFn: () =>
				createTaskRelationAction(task.organizationId, task.id, relation.taskId, relation.type, sseClientId),
			toastMessages: {
				loading: { title: "Adding relation..." },
				success: {
					title: "Relation added",
					description: `${RELATION_TOAST_LABELS[relation.type]} ${relation.shortId ? formatTaskKey(org?.shortId ?? "", relation.shortId) : relation.title}`,
				},
				error: { title: "Failed to add relation" },
			},
		});
		setResult(
			(prev) =>
				prev && {
					...prev,
					relations: prev.relations.filter((r) => r.taskId !== relation.taskId),
				}
		);
	};
	const dismissRelation = (taskId: string) =>
		setResult(
			(prev) =>
				prev && {
					...prev,
					relations: prev.relations.filter((r) => r.taskId !== taskId),
				}
		);

	const applyStatus = () => {
		if (!result?.status) return;
		execute(getStatusUpdatePayload(task, result.status.value));
		setResult((prev) => prev && { ...prev, status: null });
	};
	const dismissStatus = () => setResult((prev) => prev && { ...prev, status: null });

	return {
		recommendationsAvailable,
		orgShortId: org?.shortId ?? "",
		result,
		loading,
		promptDebug,
		fetchRecommendations,
		applyLabel,
		dismissLabel,
		applyAssignee,
		dismissAssignee,
		applyPriority,
		dismissPriority,
		applyCategory,
		dismissCategory,
		applyRelease,
		dismissRelease,
		applyRelation,
		dismissRelation,
		applyStatus,
		dismissStatus,
	};
}

export type UseAiRecommendationsReturn = ReturnType<typeof useAiRecommendations>;

interface AiRecommendationsContentProps {
	recommendations: UseAiRecommendationsReturn;
	availableLabels: schema.labelType[];
	availableUsers: schema.userType[];
	categories: schema.categoryType[];
	releases: schema.releaseType[];
	isProjectAdmin: boolean;
}

const priorityLabels: Record<string, string> = {
	low: "Low",
	medium: "Medium",
	high: "High",
	urgent: "Urgent",
};

/** Renders just the recommendations content (header + suggestion chips), no outer card — used both standalone and embedded in the merged AI Insights card. */
function AiRecommendationsContent({
	recommendations: r,
	availableLabels,
	availableUsers,
	categories,
	releases,
	isProjectAdmin,
}: AiRecommendationsContentProps) {
	const { account } = useLayoutData();
	const isPlatformAdmin = account.role === "admin";

	const suggestedLabels = (r.result?.labelIds ?? [])
		.map((id) => availableLabels.find((l) => l.id === id))
		.filter((l): l is schema.labelType => Boolean(l));
	const suggestedAssignees = (r.result?.assigneeIds ?? [])
		.map((id) => availableUsers.find((u) => u.id === id))
		.filter((u): u is schema.userType => Boolean(u));
	const suggestedCategory = r.result?.categoryId ? categories.find((c) => c.id === r.result?.categoryId) : null;
	const suggestedRelease = r.result?.releaseId ? releases.find((rel) => rel.id === r.result?.releaseId) : null;
	const suggestedRelations = r.result?.relations ?? [];
	const suggestedStatus: RecommendedStatus | null = r.result?.status ?? null;

	const hasContent =
		suggestedLabels.length > 0 ||
		suggestedAssignees.length > 0 ||
		Boolean(r.result?.priority) ||
		Boolean(suggestedCategory) ||
		Boolean(suggestedRelease) ||
		suggestedRelations.length > 0 ||
		Boolean(suggestedStatus);

	const regenerateButton = isPlatformAdmin && (
		<Button
			variant="ghost"
			size="sm"
			className="h-6 px-2 text-xs ml-auto"
			onClick={() => r.fetchRecommendations(true)}
			disabled={r.loading}
		>
			{r.loading ? (
				<Spinner className="size-3" />
			) : (
				<>
					<IconRefresh size={12} className="mr-1" />
					Regenerate
				</>
			)}
		</Button>
	);

	return (
		<ContextSection
			label="Recommendations"
			leadingClassName="bg-primary/10"
			labelClassName="text-foreground"
			icon={<IconSparkles className="h-3 w-3 text-primary" />}
			trailing={regenerateButton}
		>
			{isPlatformAdmin && r.promptDebug && (
				<Collapsible className="bg-accent p-3 rounded-lg max-w-prose w-fit">
					<CollapsibleTrigger
						render={
							<div className="flex items-center gap-1 group cursor-pointer w-fit">
								<IconChevronRight
									size={12}
									className="text-muted-foreground group-data-[panel-open]:rotate-90 transition-transform"
								/>
								<span className="text-xs text-muted-foreground select-none">View prompt</span>
							</div>
						}
					/>
					<CollapsibleContent>
						<div className="flex flex-col gap-2 mt-1.5 max-h-48 overflow-y-auto">
							<pre className="text-xs text-muted-foreground whitespace-pre-wrap font-mono rounded-md px-3 py-2 leading-relaxed">
								{r.promptDebug.systemPrompt}
							</pre>
							<pre className="text-xs text-muted-foreground whitespace-pre-wrap font-mono rounded-md px-3 py-2 leading-relaxed">
								{r.promptDebug.userPrompt}
							</pre>
						</div>
					</CollapsibleContent>
				</Collapsible>
			)}

			{hasContent ? (
				<div className="flex flex-col gap-2">
					{suggestedLabels.length > 0 && (
						<div className="flex flex-col gap-1.5">
							<div className="flex flex-wrap items-center gap-2">
								<span className="text-xs text-foreground font-semibold">Labels:</span>
								{suggestedLabels.map((label) => (
									<SuggestionChip
										key={label.id}
										icon={
											label.visible === "public" ? (
												<IconCircleFilled
													size={12}
													style={{ color: label.color || "var(--foreground)" }}
													className="shrink-0"
												/>
											) : (
												<IconLockFilled
													size={12}
													style={{ color: label.color || "var(--foreground)" }}
													className="shrink-0"
												/>
											)
										}
										label={label.name}
										onApply={() => r.applyLabel(label.id)}
										onDismiss={() => r.dismissLabel(label.id)}
									/>
								))}
							</div>
						</div>
					)}

					{suggestedAssignees.length > 0 && (
						<div className="flex flex-col gap-1.5">
							<div className="flex flex-wrap items-center gap-2">
								<span className="text-xs text-foreground font-semibold">Assignees:</span>
								{suggestedAssignees.map((user) => (
									<SuggestionChip
										key={user.id}
										icon={<IconUser className="size-3.5 text-muted-foreground" />}
										label={user.displayName || user.name || user.email || "Unknown"}
										onApply={() => r.applyAssignee(user.id)}
										onDismiss={() => r.dismissAssignee(user.id)}
									/>
								))}
							</div>
						</div>
					)}

					{r.result?.priority && (
						<div className="flex flex-col gap-1.5">
							<div className="flex flex-wrap items-center gap-2">
								<span className="text-xs text-foreground font-semibold">Priority:</span>
								<SuggestionChip
									icon={<IconAlertSquareFilled className="size-3.5 text-destructive" />}
									label={priorityLabels[r.result.priority] ?? r.result.priority}
									onApply={r.applyPriority}
									onDismiss={r.dismissPriority}
								/>
							</div>
						</div>
					)}

					{suggestedStatus && (
						<div className="flex flex-col gap-1.5">
							<div className="flex flex-wrap items-center gap-2">
								<span className="text-xs text-foreground font-semibold">Status:</span>
								<SuggestionChip
									icon={
										<StatusIcon
											status={suggestedStatus.value}
											className={`size-3.5 shrink-0 ${sharedStatusConfig[suggestedStatus.value]?.className ?? ""}`}
										/>
									}
									label={`Move to ${sharedStatusConfig[suggestedStatus.value]?.label ?? suggestedStatus.value}`}
									title={suggestedStatus.reason}
									onApply={r.applyStatus}
									onDismiss={r.dismissStatus}
								/>
							</div>
						</div>
					)}

					{suggestedCategory && (
						<div className="flex flex-col gap-1.5">
							<div className="flex flex-wrap items-center gap-2">
								<span className="text-xs text-foreground font-semibold">Category:</span>
								<SuggestionChip
									icon={<IconCategory className="size-3.5 text-muted-foreground" />}
									label={suggestedCategory.name}
									onApply={r.applyCategory}
									onDismiss={r.dismissCategory}
								/>
							</div>
						</div>
					)}

					{suggestedRelease && (
						<div className="flex flex-col gap-1.5">
							<div className="flex flex-wrap items-center gap-2">
								<span className="text-xs text-foreground font-semibold">Release:</span>
								<SuggestionChip
									icon={<IconRocket className="size-3.5 text-muted-foreground" />}
									label={suggestedRelease.name}
									onApply={r.applyRelease}
									onDismiss={r.dismissRelease}
								/>
							</div>
						</div>
					)}

					{/* One row per relation type (blocking/duplicate/related) rather than a
					    single mixed "Relations:" row — groups read faster when a task has
					    more than one kind of relation suggested at once. */}
					{(["blocking", "duplicate", "related"] as const).map((type) => {
						const relationsOfType = suggestedRelations.filter((relation) => relation.type === type);
						if (relationsOfType.length === 0) return null;
						return (
							<div key={type} className="flex flex-col gap-1.5">
								<div className="flex flex-wrap items-center gap-2">
									<span className="text-xs text-foreground font-semibold">{RELATION_GROUP_LABELS[type]}:</span>
									{relationsOfType.map((relation) => (
										<SuggestionChip
											key={relation.taskId}
											icon={RELATION_ICONS[relation.type]}
											meta={formatTaskKey(r.orgShortId, relation.shortId)}
											label={relation.title}
											title={relation.reason}
											onApply={() => r.applyRelation(relation)}
											onDismiss={() => r.dismissRelation(relation.taskId)}
										/>
									))}
								</div>
							</div>
						);
					})}
				</div>
			) : (
				isProjectAdmin &&
				!r.loading && <p className="text-xs text-muted-foreground">No recommendations right now.</p>
			)}
		</ContextSection>
	);
}

interface AiRecommendationsProps extends UseAiRecommendationsProps {
	isProjectAdmin: boolean;
}

/** Whether a fetched result has anything worth showing at all — cheap check on the raw ids/fields, no need to resolve them to display objects first. */
function hasAnyRecommendation(result: RecommendationsResult | null): boolean {
	if (!result) return false;
	return (
		result.labelIds.length > 0 ||
		result.assigneeIds.length > 0 ||
		Boolean(result.priority) ||
		Boolean(result.categoryId) ||
		Boolean(result.releaseId) ||
		result.relations.length > 0 ||
		Boolean(result.status)
	);
}

/**
 * "Recommendations" — a quiet `ContextSection` row (same visual language as
 * `TaskContextBanner`'s "Related to"/"Duplicate of"/etc. rows), used both on
 * its own and composed inside `AiInsights` — there's no separate card
 * treatment to opt in/out of anymore.
 *
 * Non-admins get a fully silent feature — it only ever renders once there's
 * something to show. Admins always keep it reachable, so the
 * Regenerate/View-prompt controls stay available.
 */
export function AiRecommendations({ isProjectAdmin, ...hookProps }: AiRecommendationsProps) {
	const recommendations = useAiRecommendations(hookProps);
	const shouldRender =
		recommendations.recommendationsAvailable && (isProjectAdmin || hasAnyRecommendation(recommendations.result));

	if (!shouldRender) return null;

	const content = (
		<AiRecommendationsContent
			recommendations={recommendations}
			availableLabels={hookProps.availableLabels}
			availableUsers={hookProps.availableUsers}
			categories={hookProps.categories}
			releases={hookProps.releases}
			isProjectAdmin={isProjectAdmin}
		/>
	);

	return content;
}

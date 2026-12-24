"use client";

import { formatTaskKey } from "@repo/util";
import { IconCircleFilled, IconFileText } from "@tabler/icons-react";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { statusConfig } from "@/components/tasks/shared/config";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { type KbSearchResult, searchKnowledgeBase } from "@/lib/fetches/searchKnowledgeBase";
import { searchTasks, type TaskSearchResult } from "@/lib/fetches/searchTasks";
import type { CommandItem } from "@/types/command";

const DEBOUNCE_MS = 300;
const MIN_QUERY_LENGTH = 2;

/**
 * Hook that provides debounced server-side task and knowledge base article search for the command palette.
 * Transforms search results into CommandItem format for rendering.
 *
 * @param query - Current search input value
 * @param isOpen - Whether the command palette is open (skip search when closed)
 * @returns Tasks and articles as CommandItems, and loading state
 */
export function useCommandSearch(query: string, isOpen: boolean) {
	const navigate = useNavigate();
	const [results, setResults] = useState<CommandItem[]>([]);
	const [articleResults, setArticleResults] = useState<CommandItem[]>([]);
	const [isSearching, setIsSearching] = useState(false);
	const debouncedQuery = useDebouncedValue(query, DEBOUNCE_MS);

	const transformResult = useCallback(
		(result: TaskSearchResult): CommandItem => {
			const statusConf = statusConfig[result.status as keyof typeof statusConfig];
			// Include the formatted key (e.g. "SAY-93") so cmdk's client-side filter keeps results the
			// server matched by key rather than by title.
			const taskKey =
				result.organizationShortId && result.shortId != null
					? formatTaskKey(result.organizationShortId, result.shortId)
					: "";
			return {
				id: `search-task-${result.id}`,
				label: result.title || "Untitled task",
				icon: statusConf ? (
					statusConf.icon("h-4 w-4 shrink-0")
				) : (
					<IconCircleFilled className="h-4 w-4 shrink-0 opacity-40" />
				),
				value: `${result.title || ""} ${result.organizationName || ""} ${taskKey} ${result.shortId || ""}`,
				keywords: `task issue ${taskKey} ${result.shortId || ""} ${result.organizationName || ""}`,
				metadata: (
					<span className="flex items-center gap-1.5">
						{result.organizationName && (
							<span className="text-xs text-muted-foreground bg-accent px-1.5 py-0.5 rounded">
								{result.organizationName}
							</span>
						)}
						{result.shortId != null && (
							<span className="text-xs text-muted-foreground font-mono">
								{result.organizationShortId
									? formatTaskKey(result.organizationShortId, result.shortId)
									: result.shortId}
							</span>
						)}
					</span>
				),
				action: () => {
					navigate({
						to: "/$orgId/tasks/$taskShortId",
						params: {
							orgId: result.organizationId,
							taskShortId: String(result.shortId || "0"),
						},
					});
				},
			};
		},
		[navigate]
	);

	const transformArticle = useCallback(
		(result: KbSearchResult): CommandItem => ({
			id: `search-kb-article-${result.id}`,
			label: result.title || "Untitled article",
			icon: <IconFileText className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />,
			// The server matched on the body too, so give cmdk's client-side filter the snippet as well as the title.
			value: `${result.title} ${result.collection.name} ${result.organizationName}`,
			keywords: `article knowledge base kb ${result.collection.name} ${result.organizationName} ${result.snippet ?? ""}`,
			metadata: (
				<span className="flex items-center gap-1.5">
					<span className="text-xs text-muted-foreground bg-accent px-1.5 py-0.5 rounded">
						{result.organizationName}
					</span>
					<span className="text-xs text-muted-foreground">{result.collection.name}</span>
				</span>
			),
			action: () => {
				navigate({
					to: "/$orgId/kb/$collectionId/$articleId",
					params: { orgId: result.organizationId, collectionId: result.collection.id, articleId: result.id },
				});
			},
		}),
		[navigate]
	);

	useEffect(() => {
		// Clear results when palette closes or the debounced query is too short
		if (!isOpen || debouncedQuery.trim().length < MIN_QUERY_LENGTH) {
			setResults([]);
			setArticleResults([]);
			setIsSearching(false);
			return;
		}

		let cancelled = false;
		setIsSearching(true);

		// Silently fail on network errors / aborts: each list falls back to empty on its own.
		Promise.all([
			searchTasks(debouncedQuery).catch(() => []),
			searchKnowledgeBase(debouncedQuery, { limit: 5 }).catch(() => []),
		])
			.then(([tasks, articles]) => {
				if (cancelled) return;
				setResults(tasks.map(transformResult));
				setArticleResults(articles.map(transformArticle));
			})
			.finally(() => {
				if (!cancelled) setIsSearching(false);
			});

		return () => {
			cancelled = true;
		};
	}, [debouncedQuery, isOpen, transformResult, transformArticle]);

	return { results, articleResults, isSearching };
}

import type { KbAdminArticle, schema } from "@repo/database";
import { checkKbWrite, type Edition, getLimitsForEdition, type KbWriteAction } from "@repo/edition";
import { useStateManagement } from "@repo/ui/hooks/useStateManagement.ts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo } from "react";
import { useLayoutData } from "@/components/admin/shell/context";
import { useLayoutOrganization } from "@/contexts/ContextOrg";
import { useServerEventsSubscription } from "@/hooks/useServerEventsSubscription";
import { useWSMessageHandler, type WSMessageHandler } from "@/hooks/useWSMessageHandler";
import { getKnowledgeBaseAction, type KbAdminData } from "@/lib/fetches/knowledge-base";
import type { ServerEventMessage } from "@/lib/serverEvents";
import { upsertArticles } from "./board/article-board-model";

const knowledgeBaseKey = (orgId: string) => ["knowledge-base", orgId] as const;

async function fetchKnowledgeBase(orgId: string): Promise<KbAdminData> {
	const result = await getKnowledgeBaseAction(orgId);
	if (!result.success || !result.data) throw new Error(result.error ?? "Couldn't load the knowledge base.");
	return result.data;
}

/**
 * How many collections and articles the org has, for usage displays outside the knowledge base (billing). Shares the
 * knowledge base query, so it's free when the page already loaded it. Takes the org id because settings pages
 * don't have the org layout context.
 */
export function useKnowledgeBaseUsage(orgId: string) {
	const { data, isLoading } = useKnowledgeBaseCache(orgId);
	return {
		collections: data?.collections.length ?? 0,
		articles: data?.articles.length ?? 0,
		isLoading,
	};
}

/**
 * The org's knowledge base for the admin (SAY-120): collections, articles without content, and tags, kept live
 * over the `knowledgeBase` SSE room. Shared by the list page and the article page through the query cache, so
 * opening an article from the list doesn't refetch. `update` is a race-free functional write to the cache.
 */
export function useKnowledgeBase() {
	const { organization } = useLayoutOrganization();
	return useKnowledgeBaseCache(organization.id);
}

/** `useKnowledgeBase` for any org id, for pages outside the org layout (settings). */
export function useKnowledgeBaseCache(orgId: string) {
	const queryClient = useQueryClient();
	const query = useQuery({
		queryKey: knowledgeBaseKey(orgId),
		queryFn: () => fetchKnowledgeBase(orgId),
		staleTime: 60_000,
	});

	const update = useCallback(
		(updater: (prev: KbAdminData) => KbAdminData) => {
			queryClient.setQueryData<KbAdminData>(knowledgeBaseKey(orgId), (prev) => (prev ? updater(prev) : prev));
		},
		[queryClient, orgId]
	);
	const setCollections = useCallback(
		(updater: (prev: schema.kbCollectionType[]) => schema.kbCollectionType[]) =>
			update((prev) => ({ ...prev, collections: updater(prev.collections) })),
		[update]
	);
	const setArticles = useCallback(
		(updater: (prev: KbAdminArticle[]) => KbAdminArticle[]) =>
			update((prev) => ({ ...prev, articles: updater(prev.articles) })),
		[update]
	);
	const setTags = useCallback(
		(updater: (prev: schema.kbTagType[]) => schema.kbTagType[]) =>
			update((prev) => ({ ...prev, tags: updater(prev.tags) })),
		[update]
	);

	return {
		data: query.data,
		isLoading: query.isLoading,
		isError: query.isError,
		retry: query.refetch,
		setCollections,
		setArticles,
		setTags,
	};
}

/** Applies `knowledgeBase` room events to the cache. Mount once per page that shows knowledge base data. */
export function useKnowledgeBaseLiveUpdates() {
	const { organization, setOrganization } = useLayoutOrganization();
	useKnowledgeBaseEvents({ organization, setOrganization });
}

type SubscriptionOrg = Pick<Parameters<typeof useServerEventsSubscription>[0], "organization" | "setOrganization">;

/** `useKnowledgeBaseLiveUpdates` for any org, for pages outside the org layout (settings). */
export function useKnowledgeBaseEvents({ organization, setOrganization }: SubscriptionOrg) {
	const { serverEvents } = useLayoutData();
	const orgId = organization?.id ?? "";
	const { setCollections, setArticles, setTags } = useKnowledgeBaseCache(orgId);

	useServerEventsSubscription({
		serverEvents,
		orgId,
		organization,
		channel: "knowledgeBase",
		setOrganization,
	});

	const handlers: WSMessageHandler<ServerEventMessage> = {
		UPDATE_KB_COLLECTIONS: (msg) => setCollections(() => msg.data),
		UPDATE_KB_ARTICLES: (msg) => setArticles((prev) => upsertArticles(prev, msg.data)),
		DELETE_KB_ARTICLE: (msg) => setArticles((prev) => prev.filter((article) => article.id !== msg.data.id)),
		UPDATE_KB_TAGS: (msg) => setTags(() => msg.data),
	};
	const handleMessage = useWSMessageHandler<ServerEventMessage>(handlers, {});
	useEffect(() => {
		if (!serverEvents.event) return;
		serverEvents.event.addEventListener("message", handleMessage);
		return () => {
			serverEvents.event?.removeEventListener("message", handleMessage);
		};
	}, [serverEvents.event, handleMessage]);
}

/** The SSE client id to send with writes, so this tab doesn't receive its own change back. */
export function useSseClientId(): string {
	return useStateManagement<string>("sse-clientId", "").value;
}

/**
 * What the viewer may do in the knowledge base (hide or disable the rest). Permissions come from the member's
 * teams; plan rules come from `checkKbWrite` (@repo/edition), the same check the server runs, so the UI and the
 * API can't disagree. `check(action)` gives the plan verdict and message for one write.
 */
export function useKnowledgeBaseAccess(usage: { collections: number; articles: number }) {
	const { organization, permissions } = useLayoutOrganization();
	const kb = permissions.knowledgeBase;
	const canModerateVotes = !!permissions.moderation?.manageVotes;
	const edition = (import.meta.env.VITE_SAYR_EDITION ?? "community") as Edition;
	return useMemo(() => {
		const check = (action: KbWriteAction) => checkKbWrite(edition, organization.plan, usage, action);
		const createCollection = check({ type: "createCollection", visibility: "public" });
		const createArticle = check({ type: "createArticle", visibility: "public", collectionVisibility: "public" });
		const editAny = check({ type: "editCollection", visibility: "public" });
		return {
			check,
			limits: getLimitsForEdition(edition, organization.plan),
			/** Over the plan's limit after a downgrade: everything is read-only except deleting. */
			overLimit: !editAny.allowed && editAny.reason === "overLimit",
			overLimitMessage: editAny.allowed ? null : editAny.message,
			canManageCollections: !!(kb?.manage || kb?.manageCollections),
			canEditArticles: !!(kb?.manage || kb?.editDrafts),
			canPublish: !!(kb?.manage || kb?.publishDrafts),
			canDeleteArticles: !!(kb?.manage || kb?.manageCollections),
			canManageTags: !!(kb?.manage || kb?.manageTags),
			/** Remove readers' votes and feedback (SAY-128), like moderating task votes. */
			canModerateFeedback: canModerateVotes,
			createCollection,
			createArticle,
		};
	}, [edition, organization.plan, kb, canModerateVotes, usage]);
}

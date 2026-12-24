"use client";

import type { KbAdminArticle, schema } from "@repo/database";
import { headlessToast } from "@repo/ui/components/headless-toast";
import { useStateManagement } from "@repo/ui/hooks/useStateManagement.ts";
import { sendWindowMessage } from "@repo/ui/hooks/useWindowMessaging.ts";
import type { NodeJSON } from "prosekit/core";
import { useEffect, useRef, useState } from "react";

const API_URL = import.meta.env.VITE_APP_ENV === "development" ? "/backend-api" : "/api";

type SSEParams = {
	orgId?: string;
	/** Multi-org subscribe — one connection, many orgs' rooms at once (see apps/backend/routes/events/index.ts's `orgIds` query param). Mutually exclusive with `orgId`. */
	orgIds?: string[];
	/**
	 * One channel, or several comma-joined (`tasks,releases`, primary channel first) — the list form is only
	 * honoured together with `orgIds`. Built by joinChannels (lib/sse-channels.ts) and sent URL-encoded as-is.
	 */
	channel?: string;
};

const useServerEvents = (initialOrgId?: string, initialChannel?: string) => {
	const [sse, setSse] = useState<EventSource | null>(null);
	const [params, setParams] = useState<SSEParams>({
		orgId: initialOrgId,
		channel: initialChannel,
	});

	const sseRef = useRef<EventSource | null>(null);

	const { setValue: setStatus } = useStateManagement<string>("sse-status", "Disconnected");

	const { setValue: setClientId } = useStateManagement<string>("sse-clientId", "");

	const disconnectTimeRef = useRef<number | null>(null);
	const reconnectTimerRef = useRef<NodeJS.Timeout | null>(null);
	const toastTimerRef = useRef<NodeJS.Timeout | null>(null);

	const connect = (orgId?: string, channel?: string, orgIds?: string[]) => {
		setParams({ orgId, channel, orgIds });
	};

	const disconnect = () => {
		sseRef.current?.close();
		sseRef.current = null;
		setSse(null);
		setStatus("Disconnected");
	};

	// biome-ignore lint/correctness/useExhaustiveDependencies: pre-existing; behaviour-changing fix deferred
	useEffect(() => {
		const { orgId, channel, orgIds } = params;

		const connectInternal = () => {
			if (sseRef.current) {
				sseRef.current.close();
				sseRef.current = null;
			}

			setStatus("Connecting");

			const hasOrgIds = orgIds && orgIds.length > 0;
			const url = hasOrgIds
				? `${API_URL}/events?orgIds=${encodeURIComponent(orgIds.join(","))}&channel=${encodeURIComponent(
						channel || "public"
					)}`
				: orgId || channel
					? `${API_URL}/events?orgId=${encodeURIComponent(
							orgId || ""
						)}&channel=${encodeURIComponent(channel || "public")}`
					: `${API_URL}/events`;

			const source = new EventSource(url);
			sseRef.current = source;

			source.onopen = () => {
				if (toastTimerRef.current) {
					clearTimeout(toastTimerRef.current);
					toastTimerRef.current = null;
				}

				setSse(source);
				setStatus("Connected");
			};

			source.onmessage = (event) => {
				try {
					const data: ServerEventMessage = JSON.parse(event.data);

					switch (data.type) {
						case "CONNECTION_STATUS": {
							if (data.data.authenticated) {
								setStatus("Connected");
								setClientId(data.data.clientId);

								headlessToast.dismiss("sse-connection-status");

								if (disconnectTimeRef.current !== null) {
									if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);

									reconnectTimerRef.current = setTimeout(() => {
										sendWindowMessage(window, { type: "SSE_RECONNECTED" }, "*");
										disconnectTimeRef.current = null;
									}, 2000);
								}
							} else {
								disconnect();
								setStatus("Reconnecting");

								headlessToast.error({
									id: "sse-connection-status",
									title: "Connection failure",
									description: "There appears to be a connection problem.",
									action: {
										label: "Reload",
										onClick: () => location.reload(),
									},
									duration: Infinity,
								});
							}
							return;
						}

						case "MEMBER_ACTIONS":
							if (data.data.action === "REMOVED") {
								headlessToast.info({
									id: "org-member-removed",
									title: "Removed from organization",
									description: "You have been removed from the organization. Redirecting...",
								});

								setTimeout(() => {
									window.location.href = "/";
								});
							}
							return;

						default:
							return;
					}
				} catch {}
			};

			source.onerror = () => {
				source.close();
				sseRef.current = null;

				if (!disconnectTimeRef.current) {
					disconnectTimeRef.current = Date.now();
				}

				setSse(null);
				setClientId("");
				setStatus("Reconnecting");
				connectInternal();

				if (!toastTimerRef.current) {
					toastTimerRef.current = setTimeout(() => {
						toastTimerRef.current = null;

						headlessToast.error({
							id: "sse-connection-status",
							title: "Connection failure",
							description: "There appears to be a connection problem.",
							duration: Infinity,
							action: {
								label: "Reload",
								onClick: () => location.reload(),
							},
						});
					}, 5000);
				}
			};
		};

		const timeout = setTimeout(connectInternal, 100);

		window.addEventListener("online", connectInternal);

		return () => {
			clearTimeout(timeout);

			if (toastTimerRef.current) clearTimeout(toastTimerRef.current);

			window.removeEventListener("online", connectInternal);

			sseRef.current?.close();
		};
	}, [params]);

	return {
		event: sse,
		connect,
		disconnect,
	};
};

export default useServerEvents;

// Base message type with optional metadata
export type BaseMessage = {
	scope: "INDIVIDUAL" | "CHANNEL" | "PUBLIC";
	meta?: {
		ts: number; // timestamp
		channel?: string;
		orgId?: string;
	};
};

export type ServerEventMessage =
	| (BaseMessage & {
			type: "CONNECTION_STATUS";
			data: { status: string; authenticated: boolean; clientId: string };
	  })
	| (BaseMessage & {
			type: "SERVER_MESSAGE" | "ERROR";
			data: { message: string };
	  })
	| (BaseMessage & {
			type: "PING" | "PONG";
	  })
	| (BaseMessage & {
			type: "MESSAGE";
			data: {
				channel?: string;
				text?: string;
			};
	  })
	| (BaseMessage & {
			type: "SUBSCRIBED";
			data: {
				orgId: string;
				channel: string;
			};
	  })
	| (BaseMessage & {
			type: "UPDATE_ORG";
			data: schema.organizationType;
	  })
	| (BaseMessage & {
			type: "UPDATE_CATEGORIES";
			data: schema.categoryType[];
	  })
	| (BaseMessage & {
			type: "UPDATE_LABELS";
			data: schema.labelType[];
	  })
	| (BaseMessage & {
			type: "UPDATE_VIEWS";
			data: schema.savedViewType[];
	  })
	| (BaseMessage & {
			type: "UPDATE_ISSUE_TEMPLATES";
			data: schema.issueTemplateWithRelations[];
	  })
	// What the backend actually sends as `data` (apps/backend/lib/releases/broadcast.ts,
	// routes/api/internal/v1/release.ts, lib/tasks/updateTask.ts): the release ROW (created / updated /
	// published), `{ releaseId }` (labels, pull requests) or `{ taskId, releaseId }` (a task moved between
	// releases). Hence `unknown`: every reader validates — the board (lib/board/apply-lander-event.ts), the
	// org release page and releases list (lib/releases/release-page-event.ts).
	| (BaseMessage & {
			type: "UPDATE_RELEASES";
			data: unknown;
	  })
	| (BaseMessage & {
			type: "DELETE_RELEASE";
			data: { releaseId: string };
	  })
	// Knowledge base (SAY-120), `knowledgeBase` room only: the full collection list, and changed article rows.
	| (BaseMessage & {
			type: "UPDATE_KB_COLLECTIONS";
			data: schema.kbCollectionType[];
	  })
	| (BaseMessage & {
			type: "UPDATE_KB_ARTICLES";
			data: KbAdminArticle[];
	  })
	| (BaseMessage & {
			type: "DELETE_KB_ARTICLE";
			data: { id: string };
	  })
	// The full tag list (SAY-121). Articles whose tags changed arrive separately as UPDATE_KB_ARTICLES.
	| (BaseMessage & {
			type: "UPDATE_KB_TAGS";
			data: schema.kbTagType[];
	  })
	// An article's reader feedback changed (SAY-128); open feedback views refetch.
	| (BaseMessage & {
			type: "UPDATE_KB_FEEDBACK";
			data: { articleId: string };
	  })
	// Public channel: an article readers can see (or could, before this change) was published, edited, hidden, retagged
	// or deleted (SAY-123, SAY-129); readers refetch it.
	| (BaseMessage & {
			type: "UPDATE_KB_PUBLIC_ARTICLE";
			data: { articleId: string };
	  })
	// Public channel: the public knowledge base's lists changed (a public collection or tag, or the order); readers
	// refetch them (SAY-129).
	| (BaseMessage & {
			type: "UPDATE_KB_PUBLIC_INDEX";
			data: Record<string, never>;
	  })
	// Who has something open in this room, e.g. a knowledge base draft (SAY-122). `target` is what they have open
	// (an article id); `userIds` is everyone there now, deduplicated across tabs.
	| (BaseMessage & {
			type: "UPDATE_PRESENCE";
			data: { target: string; userIds: string[] };
	  })
	// Someone saved or discarded an article's shared draft (SAY-122).
	| (BaseMessage & {
			type: "UPDATE_KB_DRAFT";
			data: {
				articleId: string;
				content: NodeJSON | null;
				/** A title change waiting to be published, or null. */
				title: string | null;
				revision: number;
				updatedBy: string | null;
				updatedAt: string;
			};
	  })
	| (BaseMessage & {
			type: "UPDATE_RELEASE_STATUS_UPDATES";
			data: { releaseId: string };
	  })
	| (BaseMessage & {
			type: "UPDATE_RELEASE_COMMENTS";
			data: { releaseId: string };
	  })
	| (BaseMessage & {
			type: "CREATE_TASK";
			data: schema.TaskWithLabels;
	  })
	| (BaseMessage & {
			type: "UPDATE_TASK";
			data: schema.TaskWithLabels;
	  })
	| (BaseMessage & {
			type: "UPDATE_TASK_VOTE";
			data: {
				id: schema.TaskWithLabels["id"];
				voteCount: schema.TaskWithLabels["voteCount"];
			};
	  })
	| (BaseMessage & {
			type: "UPDATE_TASK_COMMENTS";
			data: {
				id: string;
			};
	  })
	| (BaseMessage & {
			type: "MEMBER_ACTIONS";
			data: { action: "ADDED" | "REMOVED"; orgId: string; userId: string };
	  })
	| (BaseMessage & {
			type: "NEW_NOTIFICATION";
			data: schema.NotificationWithDetails;
	  })
	| (BaseMessage & {
			type: "NOTIFICATION_READ";
			data: { id?: string; all?: boolean; organizationId?: string };
	  });

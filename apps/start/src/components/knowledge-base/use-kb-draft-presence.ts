import { useEffect, useState } from "react";
import { useLayoutData } from "@/components/admin/shell/context";
import { useWSMessageHandler, type WSMessageHandler } from "@/hooks/useWSMessageHandler";
import { setKbArticlePresenceAction } from "@/lib/fetches/knowledge-base";
import type { ServerEventMessage } from "@/lib/serverEvents";
import { useSseClientId } from "./use-knowledge-base";

/** Numbers this tab's presence calls in the order they're made (see `setKbArticlePresenceAction`). */
let presenceSeq = 0;

/**
 * Who else has this article's draft open (SAY-122), as user ids, not counting the viewer (in any of their tabs).
 * Mount only while the draft is shown: it tells the server this tab has the draft open, and unmounting says it left.
 * The server keeps that on the tab's SSE connection, so it's also cleared when the tab closes or reconnects, and it's
 * re-sent here when the connection id changes.
 */
export function useKbDraftPresence(orgId: string, articleId: string): string[] {
	const { serverEvents, account } = useLayoutData();
	const sseClientId = useSseClientId();
	const [userIds, setUserIds] = useState<string[]>([]);

	useEffect(() => {
		if (!sseClientId || !orgId || !articleId) {
			setUserIds([]);
			return;
		}
		let cancelled = false;
		void setKbArticlePresenceAction(orgId, articleId, sseClientId, ++presenceSeq).then((result) => {
			if (!cancelled && result.success && result.data) setUserIds(result.data.userIds);
		});
		return () => {
			cancelled = true;
			void setKbArticlePresenceAction(orgId, null, sseClientId, ++presenceSeq, { keepalive: true });
		};
	}, [orgId, articleId, sseClientId]);

	const handlers: WSMessageHandler<ServerEventMessage> = {
		UPDATE_PRESENCE: (msg) => {
			if (msg.data.target === articleId) setUserIds(msg.data.userIds);
		},
	};
	const handleMessage = useWSMessageHandler<ServerEventMessage>(handlers, {});
	useEffect(() => {
		if (!serverEvents.event) return;
		serverEvents.event.addEventListener("message", handleMessage);
		return () => {
			serverEvents.event?.removeEventListener("message", handleMessage);
		};
	}, [serverEvents.event, handleMessage]);

	return userIds.filter((id) => id !== account?.id);
}

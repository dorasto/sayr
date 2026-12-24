import { type ReactNode, useEffect, useMemo } from "react";
import { usePage, usePanel } from "@/components/generic/use-page";
import { usePanelViewportDefaults } from "@/hooks/portal/usePanelViewportDefaults";
import { KB_PANEL, KB_PANEL_ID } from "./kb-panel";

/**
 * Puts `content` (memoised by the caller) in the knowledge base panel and returns the `panels` prop for `Page`. Gated
 * on `isRegistered`, since `Page` registers panels in its client-only pass.
 */
export function useKbPanel(content: ReactNode) {
	const { setPanelContent } = usePage();
	const panel = usePanel(KB_PANEL_ID);
	const { modal, defaultOpen } = usePanelViewportDefaults(KB_PANEL_ID);

	useEffect(() => {
		if (!panel.isRegistered) return;
		setPanelContent(KB_PANEL_ID, content);
	}, [panel.isRegistered, setPanelContent, content]);

	return useMemo(() => ({ right: { ...KB_PANEL, modal, defaultOpen } }), [modal, defaultOpen]);
}

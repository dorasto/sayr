import type { PanelConfig } from "@/components/generic/page";

export const KB_PANEL_ID = "public-kb-panel";

/**
 * The knowledge base pages' right-hand panel, set up like the changelog's (`CHANGELOG_PANEL`): no panel surface or
 * header on desktop, so the tiles float beside the page, offset to clear the page bar.
 */
export const KB_PANEL: PanelConfig = {
	id: KB_PANEL_ID,
	header: { title: "Overview", showClose: false },
	defaultOpen: true,
	persistOpenState: false,
	width: "30dvw",
	fitContent: true,
	resizable: false,
	height: "70dvh",
	minWidth: 280,
	maxWidth: 400,
	classNames: {
		desktop: {
			popup: "bg-transparent border-transparent",
			content: "p-0 pt-11",
			header: "hidden",
		},
	},
};

import { Button } from "@repo/ui/components/button";
import { cn } from "@repo/ui/lib/utils";
import { IconLayoutSidebarRight, IconLayoutSidebarRightFilled } from "@tabler/icons-react";
import type { ReactNode } from "react";
import { usePage, usePanel } from "@/components/generic/use-page";
import { sidebarActions } from "@/lib/sidebar/sidebar-store";
import { PUBLIC_BOARD_PANEL_ID } from "./BoardRailContent";

/**
 * The board's top bar (the Page `header`, h-11 on desktop, h-14 on phones): just the toggle that hides and shows the
 * right-hand panel. The toggle is how a closed panel comes back, and how the panel is opened below 1024px, where it
 * never opens by itself. Tabs, sort and filters live in `BoardFeedbackCard` above the posts. The changelog reuses it for
 * its own panel (`panelId`), and the knowledge base pages put their back link on its left (`children`).
 */
export function BoardPageBar({
	panelId = PUBLIC_BOARD_PANEL_ID,
	children,
}: {
	panelId?: string;
	children?: ReactNode;
}) {
	const panel = usePanel(panelId);
	const { closePanel } = usePage();

	return (
		<div
			className={cn(
				"flex h-11 shrink-0 items-center px-3 md:h-11 sticky top-0 z-50",
				children ? "justify-between" : "justify-end"
			)}
		>
			{children}
			<Button
				type="button"
				variant={panel.isOpen ? "secondary" : "ghost"}
				size="sm"
				aria-label={panel.isOpen ? "Hide panel" : "Show panel"}
				aria-pressed={panel.isOpen}
				className="h-6 w-6 shrink-0 gap-2 p-1"
				onClick={() => (panel.isOpen ? closePanel(panelId) : sidebarActions.setOpen(panelId, true))}
			>
				{panel.isOpen ? <IconLayoutSidebarRightFilled /> : <IconLayoutSidebarRight />}
			</Button>
		</div>
	);
}

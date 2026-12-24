import { Tile, TileHeader, TileIcon, TileTitle } from "@repo/ui/components/doras-ui/tile";
import type { ReactNode } from "react";

interface KbRailSectionProps {
	icon: ReactNode;
	title: string;
	/** Shown at the right of the title, e.g. the members-only "Open in the admin app" icon. */
	action?: ReactNode;
	children: ReactNode;
}

/** One tile in a knowledge base page's right-hand panel, styled like the changelog's. */
export function KbRailSection({ icon, title, action, children }: KbRailSectionProps) {
	return (
		<Tile className="flex-col items-stretch gap-2 md:w-full">
			<div className="flex w-full items-center gap-2">
				<TileHeader className="min-w-0 flex-1">
					<TileIcon>{icon}</TileIcon>
					<TileTitle className="text-sm">{title}</TileTitle>
				</TileHeader>
				{action}
			</div>
			{children}
		</Tile>
	);
}

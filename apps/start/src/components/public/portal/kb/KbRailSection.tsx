import { Tile, TileHeader, TileIcon, TileTitle } from "@repo/ui/components/doras-ui/tile";
import type { ReactNode } from "react";

interface KbRailSectionProps {
	icon: ReactNode;
	title: string;
	children: ReactNode;
}

/** One tile in a knowledge base page's right-hand panel, styled like the changelog's. */
export function KbRailSection({ icon, title, children }: KbRailSectionProps) {
	return (
		<Tile className="flex-col items-stretch gap-2 md:w-full">
			<TileHeader className="w-full">
				<TileIcon>{icon}</TileIcon>
				<TileTitle className="text-sm">{title}</TileTitle>
			</TileHeader>
			{children}
		</Tile>
	);
}

import type { ReactNode } from "react";

interface KbPageHeaderProps {
	title: string;
	description?: ReactNode;
}

/** Title and intro line at the top of the knowledge base home and collection pages, like the changelog's. */
export function KbPageHeader({ title, description }: KbPageHeaderProps) {
	return (
		<header className="mb-4 border-b px-1 pb-4">
			<h1 className="font-semibold! text-2xl! text-foreground tracking-tight">{title}</h1>
			{description && <p className="mt-1 text-muted-foreground text-sm">{description}</p>}
		</header>
	);
}

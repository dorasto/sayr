import { buttonVariants } from "@repo/ui/components/button";
import { cn } from "@repo/ui/lib/utils";
import { IconArrowLeft } from "@tabler/icons-react";
import type { ReactNode } from "react";

/** Contents of the back link in a knowledge base page bar; render it inside a `Link` with `kbBackLinkClass`. */
export function KbBackLinkLabel({ children }: { children: ReactNode }) {
	return (
		<>
			<IconArrowLeft aria-hidden className="size-4" />
			<span className="truncate">{children}</span>
		</>
	);
}

/** Classes for the back link in a knowledge base page bar, like the release page's "Changelog" link. */
export const kbBackLinkClass = cn(buttonVariants({ variant: "ghost", size: "sm" }), "h-6 min-w-0 gap-2 px-2");

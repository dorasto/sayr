import { cn } from "@repo/ui/lib/utils";

/** Classes for a row link in a knowledge base panel tile; `active` marks the page you're on. */
export function kbRailLinkClass(active?: boolean) {
	return cn(
		"flex items-center gap-2 rounded-md px-1.5 py-1 text-sm outline-none transition-colors hover:bg-secondary focus-visible:bg-secondary",
		active && "bg-secondary font-medium"
	);
}

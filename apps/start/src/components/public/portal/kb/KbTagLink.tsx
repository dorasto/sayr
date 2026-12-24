import { cn } from "@repo/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { LabelTag } from "@/components/public/portal/ui/LabelTag";
import type { PublicKbTag } from "@/lib/serverFunctions/publicKnowledgeBase";

interface KbTagLinkProps {
	orgSlug: string;
	tag: PublicKbTag;
	active?: boolean;
}

/** A knowledge base tag that opens the knowledge base home filtered to it. */
export function KbTagLink({ orgSlug, tag, active }: KbTagLinkProps) {
	return (
		<Link
			to="/orgs/$orgSlug/kb"
			params={{ orgSlug }}
			search={{ tag: tag.id }}
			aria-current={active ? "page" : undefined}
			className={cn(
				"inline-flex h-6 items-center rounded-md bg-secondary px-2 outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
				active && "bg-accent [&_span]:text-foreground"
			)}
		>
			<LabelTag label={tag} className="text-xs" />
		</Link>
	);
}

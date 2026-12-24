import { badgeVariants } from "@repo/ui/components/badge";
import { cn } from "@repo/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { LabelBadge } from "@/components/board/fields/label-badge";
import type { PublicKbTag } from "@/lib/serverFunctions/publicKnowledgeBase";

interface KbTagLinkProps {
	orgSlug: string;
	tag: PublicKbTag;
	active?: boolean;
}

/**
 * A knowledge base tag that opens the knowledge base home filtered to it. Drawn exactly like a label on a post (the
 * board's `FieldLabel`: secondary pill, round colour dot), so tags and labels look the same on the public page.
 */
export function KbTagLink({ orgSlug, tag, active }: KbTagLinkProps) {
	return (
		<Link
			to="/orgs/$orgSlug/kb"
			params={{ orgSlug }}
			search={{ tag: tag.id }}
			aria-current={active ? "page" : undefined}
			className={cn(
				badgeVariants({ variant: "secondary" }),
				"h-5 max-w-40 gap-1 px-1.5 font-medium text-[11px] hover:bg-accent",
				active && "bg-accent ring-1 ring-border"
			)}
		>
			<LabelBadge label={tag} />
		</Link>
	);
}

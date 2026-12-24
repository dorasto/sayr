import { Button } from "@repo/ui/components/button";
import { IconBulb } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { KbRailSection } from "./KbRailSection";

/** "Can't find it?": sends readers to the Feedback board, like the changelog's "Got an idea?". */
export function KbFeedbackTile({ orgSlug }: { orgSlug: string }) {
	return (
		<KbRailSection icon={<IconBulb />} title="Can't find it?">
			<p className="px-1.5 text-muted-foreground text-xs">Ask the team on the Feedback board.</p>
			<Button
				render={<Link to="/orgs/$orgSlug" params={{ orgSlug }} />}
				nativeButton={false}
				variant="outline"
				size="sm"
				className="w-full max-md:h-11"
			>
				Share feedback
			</Button>
		</KbRailSection>
	);
}

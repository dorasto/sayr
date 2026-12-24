import { IconTag } from "@tabler/icons-react";
import type { PublicKbTag } from "@/lib/serverFunctions/publicKnowledgeBase";
import { KbRailSection } from "./KbRailSection";
import { KbTagLink } from "./KbTagLink";

interface KbTagsTileProps {
	orgSlug: string;
	tags: ReadonlyArray<PublicKbTag>;
	activeTagId?: string;
}

/** The tags in use, each opening the knowledge base home filtered to it. Hidden when there are none. */
export function KbTagsTile({ orgSlug, tags, activeTagId }: KbTagsTileProps) {
	if (tags.length === 0) return null;
	return (
		<KbRailSection icon={<IconTag />} title="Tags">
			<div className="flex flex-wrap gap-1.5 px-1.5 pb-1.5">
				{tags.map((tag) => (
					<KbTagLink key={tag.id} orgSlug={orgSlug} tag={tag} active={tag.id === activeTagId} />
				))}
			</div>
		</KbRailSection>
	);
}

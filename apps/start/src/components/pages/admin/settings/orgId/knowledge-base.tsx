import { checkKbWrite, type Edition } from "@repo/edition";
import { Label } from "@repo/ui/components/label";
import { useMemo } from "react";
import { KbTagRow } from "@/components/knowledge-base/kb-tag-row";
import { useKbTagActions } from "@/components/knowledge-base/use-kb-tag-actions";
import { useKnowledgeBaseCache, useKnowledgeBaseEvents } from "@/components/knowledge-base/use-knowledge-base";
import { useLayoutOrganizationSettings } from "@/contexts/ContextOrgSettings";

/**
 * Organization settings → Knowledge base (SAY-121): the knowledge base's tags. They're separate from task and
 * release labels. Editing needs `knowledgeBase.manageTags`; private tags need a plan with private content.
 */
export default function SettingsOrganizationKnowledgeBasePage() {
	const { organization, setOrganization, permissions } = useLayoutOrganizationSettings();
	const { data, isLoading } = useKnowledgeBaseCache(organization.id);
	useKnowledgeBaseEvents({ organization, setOrganization });
	const actions = useKbTagActions(organization.id);

	const kb = permissions.knowledgeBase;
	const canManage = !!(kb?.manage || kb?.manageTags);
	const tags = data?.tags ?? [];

	const articleCounts = useMemo(() => {
		const counts = new Map<string, number>();
		for (const article of data?.articles ?? []) {
			for (const tag of article.tags) counts.set(tag.id, (counts.get(tag.id) ?? 0) + 1);
		}
		return counts;
	}, [data?.articles]);

	const edition = (import.meta.env.VITE_SAYR_EDITION ?? "community") as Edition;
	const privateCheck = checkKbWrite(
		edition,
		organization.plan,
		{ collections: data?.collections.length ?? 0, articles: data?.articles.length ?? 0 },
		{ type: "editTag", visibility: "private" }
	);
	const privateBlockedMessage = privateCheck.allowed ? null : privateCheck.message;

	return (
		<div className="flex flex-col gap-3">
			<Label variant={"subheading"}>Tags</Label>
			<p className="text-sm text-muted-foreground">
				Tags group related articles across collections. They're separate from task and release labels.
			</p>
			{isLoading ? (
				<div className="h-24 animate-pulse rounded-lg bg-muted/40" />
			) : (
				<div className="bg-card rounded-lg flex flex-col">
					{canManage && (
						<KbTagRow
							privateBlockedMessage={privateBlockedMessage}
							onCreate={async (input) => !!(await actions.createTag(input))}
						/>
					)}
					{tags.map((tag) => (
						<KbTagRow
							key={tag.id}
							tag={tag}
							articleCount={articleCounts.get(tag.id) ?? 0}
							disabled={!canManage}
							privateBlockedMessage={privateBlockedMessage}
							onUpdate={actions.updateTag}
							onDelete={actions.deleteTag}
						/>
					))}
					{!canManage && tags.length === 0 && <p className="p-3 text-sm text-muted-foreground">No tags yet.</p>}
				</div>
			)}
		</div>
	);
}

import { checkKbWrite, type Edition } from "@repo/edition";
import { Tile, TileAction, TileDescription, TileHeader, TileTitle } from "@repo/ui/components/doras-ui/tile";
import { headlessToast } from "@repo/ui/components/headless-toast";
import { Label } from "@repo/ui/components/label";
import { Switch } from "@repo/ui/components/switch";
import { useStateManagement } from "@repo/ui/hooks/useStateManagement.ts";
import { useMemo, useState } from "react";
import { KbTagRow } from "@/components/knowledge-base/kb-tag-row";
import { useKbTagActions } from "@/components/knowledge-base/use-kb-tag-actions";
import { useKnowledgeBaseCache, useKnowledgeBaseEvents } from "@/components/knowledge-base/use-knowledge-base";
import { useLayoutOrganizationSettings } from "@/contexts/ContextOrgSettings";
import { updateOrganizationAction } from "@/lib/fetches/organization";

/**
 * Organization settings → Knowledge base (SAY-121): whether it shows on the public page (SAY-126, org admins only,
 * like the other public page settings) and the knowledge base's tags. Tags are separate from task and release labels.
 * Editing them needs `knowledgeBase.manageTags`; private tags need a plan with private content.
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

	const { value: sseClientId } = useStateManagement<string>("sse-clientId", "");
	const [savingPublic, setSavingPublic] = useState(false);
	const isAdmin = !!permissions.admin?.administrator;
	const publicEnabled = !!organization.settings?.publicKnowledgeBase;

	const togglePublic = async (checked: boolean) => {
		const previous = organization;
		setOrganization({ ...previous, settings: { ...previous.settings, publicKnowledgeBase: checked } });
		setSavingPublic(true);
		try {
			const result = await updateOrganizationAction(
				previous.id,
				{
					name: previous.name,
					slug: previous.slug,
					shortId: previous.shortId,
					// Scoped patch: only this key (the backend merges it onto the current settings).
					settings: { publicKnowledgeBase: checked },
				},
				sseClientId
			);
			if (result.success) {
				setOrganization({ ...result.data, members: previous.members });
				headlessToast.success({ title: checked ? "Knowledge base is public" : "Knowledge base hidden" });
			} else {
				setOrganization(previous);
				headlessToast.error({ title: result.error || "Failed to update setting" });
			}
		} catch {
			setOrganization(previous);
			headlessToast.error({ title: "Failed to update setting" });
		} finally {
			setSavingPublic(false);
		}
	};

	return (
		<div className="flex flex-col gap-3">
			<Label variant={"subheading"}>Public page</Label>
			<div className="bg-card rounded-lg flex flex-col">
				<Tile className="md:w-full" variant={"transparent"}>
					<TileHeader className="md:w-full">
						<TileTitle className="text-sm">Show on the public page</TileTitle>
						<TileDescription className="text-xs leading-normal!">
							Published articles that are public, in public collections, appear under Knowledge base on your
							organization's public page.
							{!isAdmin && " Only organization admins can change this."}
						</TileDescription>
					</TileHeader>
					<TileAction>
						<Switch
							checked={publicEnabled}
							disabled={!isAdmin || savingPublic}
							onCheckedChange={(checked) => void togglePublic(checked)}
						/>
					</TileAction>
				</Tile>
			</div>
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

import { createFileRoute } from "@tanstack/react-router";
import { SubWrapper } from "@/components/generic/wrapper";
import SettingsOrganizationKnowledgeBasePage from "@/components/pages/admin/settings/orgId/knowledge-base";
import { seo } from "@/seo";

export const Route = createFileRoute("/(admin)/settings/org/$orgId/knowledge-base/")({
	head: () => ({ meta: seo({ title: "Knowledge base · Settings" }) }),
	component: RouteComponent,
});

function RouteComponent() {
	return (
		<SubWrapper
			title="Knowledge base"
			description="Show your knowledge base on the public page, and manage the tags that group articles across collections."
			style="compact"
		>
			<SettingsOrganizationKnowledgeBasePage />
		</SubWrapper>
	);
}

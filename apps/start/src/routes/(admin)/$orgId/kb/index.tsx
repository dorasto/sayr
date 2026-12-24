import { createFileRoute } from "@tanstack/react-router";
import OrganizationKnowledgeBasePage from "@/components/pages/admin/orgid/knowledge-base";

export const Route = createFileRoute("/(admin)/$orgId/kb/")({
	component: RouteComponent,
});

function RouteComponent() {
	return <OrganizationKnowledgeBasePage />;
}

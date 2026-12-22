import { createFileRoute } from "@tanstack/react-router";
import OrganizationKnowledgeBasePage from "@/components/pages/admin/orgid/knowledge-base";

export const Route = createFileRoute("/(admin)/$orgId/knowledge-base/")({
	component: RouteComponent,
});

function RouteComponent() {
	return <OrganizationKnowledgeBasePage />;
}

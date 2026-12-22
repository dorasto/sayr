import { createFileRoute, Outlet } from "@tanstack/react-router";
import { KnowledgeBaseProvider } from "@/components/knowledge-base/knowledge-base-context";

// One provider for the list and article pages, so going between them keeps the same data and live updates.
export const Route = createFileRoute("/(admin)/$orgId/knowledge-base")({
	component: RouteComponent,
});

function RouteComponent() {
	return (
		<KnowledgeBaseProvider>
			<Outlet />
		</KnowledgeBaseProvider>
	);
}

import { createFileRoute } from "@tanstack/react-router";
import KnowledgeBaseArticlePage from "@/components/pages/admin/orgid/knowledge-base/article";

export const Route = createFileRoute("/(admin)/$orgId/knowledge-base/$articleId")({
	component: RouteComponent,
});

function RouteComponent() {
	const { articleId } = Route.useParams();
	return <KnowledgeBaseArticlePage articleId={articleId} />;
}

import { createFileRoute } from "@tanstack/react-router";
import KnowledgeBaseArticlePage from "@/components/pages/admin/orgid/knowledge-base/article";

// The collection is in the URL so it reads like where the article lives; the article id alone finds it, and the page
// corrects the collection part if the article has moved.
export const Route = createFileRoute("/(admin)/$orgId/kb/$collectionId/$articleId")({
	component: RouteComponent,
});

function RouteComponent() {
	const { articleId } = Route.useParams();
	return <KnowledgeBaseArticlePage articleId={articleId} />;
}

import { createFileRoute, redirect } from "@tanstack/react-router";
import { KbArticleView } from "@/components/public/portal/kb/KbArticleView";
import { KbNotFound } from "@/components/public/portal/kb/KbNotFound";
import { fetchPublicKbArticle } from "@/lib/serverFunctions/publicKnowledgeBase";
import { getOgImageUrl, seo } from "@/seo";

export const Route = createFileRoute("/orgs/$orgSlug/kb/$collectionSlug/$articleSlug")({
	loader: async ({ params, context }) => {
		const result = await fetchPublicKbArticle({
			data: {
				slug: (context as { systemSlug?: string | null })?.systemSlug || params.orgSlug,
				collectionSlug: params.collectionSlug,
				articleSlug: params.articleSlug,
			},
		});
		// Moved to another collection, or renamed: send readers to the current URL.
		if (result.kind === "redirect") {
			throw redirect({
				to: "/orgs/$orgSlug/kb/$collectionSlug/$articleSlug",
				params: { orgSlug: params.orgSlug, collectionSlug: result.collectionSlug, articleSlug: result.articleSlug },
				statusCode: 301,
			});
		}
		return result;
	},
	head: ({ loaderData }) => {
		if (loaderData?.kind !== "article") return { meta: seo({ title: "Article not found" }) };
		const { article, collection, org } = loaderData;
		const jsonLd = {
			"@context": "https://schema.org",
			"@type": "TechArticle",
			headline: article.title,
			description: article.description || undefined,
			dateModified: article.updatedAt,
			articleSection: collection.name,
			keywords: article.tags.map((t) => t.name).join(", ") || undefined,
			publisher: { "@type": "Organization", name: org.name },
		};
		return {
			meta: seo({
				title: `${article.title} · ${org.name}`,
				description: article.description || undefined,
				image: getOgImageUrl({
					title: article.title,
					subtitle: collection.name,
					meta: org.name,
					logo: org.logo || undefined,
				}),
			}),
			// Escaped like the post page's JSON-LD, so article text can't close the script tag.
			scripts: [
				{
					type: "application/ld+json",
					children: JSON.stringify(jsonLd)
						.replace(/</g, "\\u003c")
						.replace(/\u2028/g, "\\u2028")
						.replace(/\u2029/g, "\\u2029"),
				},
			],
		};
	},
	component: KbArticleRoute,
});

function KbArticleRoute() {
	const { orgSlug } = Route.useParams();
	const data = Route.useLoaderData();
	if (data.kind !== "article") return <KbNotFound orgSlug={orgSlug} kind="article" />;
	return (
		<KbArticleView orgSlug={orgSlug} article={data.article} collection={data.collection} siblings={data.siblings} />
	);
}

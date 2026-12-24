import { createFileRoute } from "@tanstack/react-router";
import { KbHome } from "@/components/public/portal/kb/KbHome";
import { KbNotFound } from "@/components/public/portal/kb/KbNotFound";
import { fetchPublicKbIndex } from "@/lib/serverFunctions/publicKnowledgeBase";
import { getOgImageUrl, seo } from "@/seo";

export const Route = createFileRoute("/orgs/$orgSlug/kb/")({
	validateSearch: (search: Record<string, unknown>): { tag?: string } =>
		typeof search.tag === "string" && search.tag ? { tag: search.tag } : {},
	loader: async ({ params, context }) =>
		fetchPublicKbIndex({
			data: { slug: (context as { systemSlug?: string | null })?.systemSlug || params.orgSlug },
		}),
	head: ({ loaderData }) => ({
		meta: seo({
			title: `Knowledge base${loaderData?.org ? ` · ${loaderData.org.name}` : ""}`,
			description: loaderData?.org ? `Guides and answers from ${loaderData.org.name}.` : undefined,
			image: getOgImageUrl({
				type: "simple",
				logo: loaderData?.org?.logo || undefined,
				title: loaderData?.org?.name || undefined,
				subtitle: "Knowledge base",
			}),
		}),
	}),
	component: KbHomeRoute,
});

function KbHomeRoute() {
	const { orgSlug } = Route.useParams();
	const { tag } = Route.useSearch();
	const { org, collections, tags } = Route.useLoaderData();
	if (!org || collections.length === 0) return <KbNotFound orgSlug={orgSlug} kind="knowledge-base" />;
	return <KbHome orgSlug={orgSlug} orgName={org.name} collections={collections} tags={tags} tagId={tag} />;
}

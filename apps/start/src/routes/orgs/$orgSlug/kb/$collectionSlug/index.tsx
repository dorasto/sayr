import { createFileRoute, redirect } from "@tanstack/react-router";
import { KbCollectionView } from "@/components/public/portal/kb/KbCollectionView";
import { KbNotFound } from "@/components/public/portal/kb/KbNotFound";
import { fetchPublicKbIndex } from "@/lib/serverFunctions/publicKnowledgeBase";
import { getOgImageUrl, seo } from "@/seo";

export const Route = createFileRoute("/orgs/$orgSlug/kb/$collectionSlug/")({
	loader: async ({ params, context }) => {
		const result = await fetchPublicKbIndex({
			data: {
				slug: (context as { systemSlug?: string | null })?.systemSlug || params.orgSlug,
				collectionSlug: params.collectionSlug,
			},
		});
		// An old slug: send readers to the collection's current one.
		if (result.collectionRedirect) {
			throw redirect({
				to: "/orgs/$orgSlug/kb/$collectionSlug",
				params: { orgSlug: params.orgSlug, collectionSlug: result.collectionRedirect },
				statusCode: 301,
			});
		}
		return { ...result, collection: result.collections.find((c) => c.slug === params.collectionSlug) ?? null };
	},
	head: ({ loaderData }) => ({
		meta: seo({
			title: loaderData?.collection
				? `${loaderData.collection.name} · ${loaderData.org?.name ?? "Knowledge base"}`
				: "Knowledge base",
			description: loaderData?.collection?.description || undefined,
			image: getOgImageUrl({
				type: "simple",
				logo: loaderData?.org?.logo || undefined,
				title: loaderData?.collection?.name || loaderData?.org?.name || undefined,
				subtitle: "Knowledge base",
			}),
		}),
	}),
	component: KbCollectionRoute,
});

function KbCollectionRoute() {
	const { orgSlug } = Route.useParams();
	const { collection, collections, tags } = Route.useLoaderData();
	if (!collection) return <KbNotFound orgSlug={orgSlug} kind="collection" />;
	return <KbCollectionView orgSlug={orgSlug} collection={collection} collections={collections} tags={tags} />;
}

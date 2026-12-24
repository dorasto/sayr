import type { schema } from "@repo/database";
import { headlessToast } from "@repo/ui/components/headless-toast";
import { useMemo } from "react";
import { createKbTagAction, deleteKbTagAction, type KbTagInput, updateKbTagAction } from "@/lib/fetches/knowledge-base";
import { useKnowledgeBaseCache, useSseClientId } from "./use-knowledge-base";

/**
 * Create, edit and delete knowledge base tags (SAY-121), updating the shared knowledge base cache. Takes the org id
 * so it works both in the org layout (article tag picker) and in settings. Only failures show a toast.
 */
export function useKbTagActions(orgId: string) {
	const { setTags, setArticles } = useKnowledgeBaseCache(orgId);
	const sseClientId = useSseClientId();

	return useMemo(() => {
		const fail = (title: string, error?: string) => {
			headlessToast.error({ title, description: error });
		};
		return {
			createTag: async (input: KbTagInput): Promise<schema.kbTagType | null> => {
				const result = await createKbTagAction(orgId, input, sseClientId);
				if (!result.success || !result.data) {
					fail("Couldn't create tag", result.error);
					return null;
				}
				const { tags, tag } = result.data;
				setTags(() => tags);
				return tag;
			},
			updateTag: async (tagId: string, input: Partial<KbTagInput>): Promise<boolean> => {
				const result = await updateKbTagAction(orgId, tagId, input, sseClientId);
				if (!result.success || !result.data) {
					fail("Couldn't save tag", result.error);
					return false;
				}
				const { tags, tag } = result.data;
				setTags(() => tags);
				// Article rows carry a copy of their tags.
				setArticles((prev) =>
					prev.map((article) =>
						article.tags.some((t) => t.id === tagId)
							? {
									...article,
									tags: article.tags.map((t) =>
										t.id === tagId
											? { id: tag.id, name: tag.name, color: tag.color, visible: tag.visible }
											: t
									),
								}
							: article
					)
				);
				return true;
			},
			deleteTag: async (tagId: string): Promise<boolean> => {
				const result = await deleteKbTagAction(orgId, tagId, sseClientId);
				if (!result.success || !result.data) {
					fail("Couldn't delete tag", result.error);
					return false;
				}
				setTags(() => result.data?.tags ?? []);
				setArticles((prev) =>
					prev.map((article) =>
						article.tags.some((t) => t.id === tagId)
							? { ...article, tags: article.tags.filter((t) => t.id !== tagId) }
							: article
					)
				);
				return true;
			},
		};
	}, [orgId, sseClientId, setTags, setArticles]);
}

import { Button } from "@repo/ui/components/button";
import { IconArrowBackUp } from "@tabler/icons-react";
import type { NodeJSON } from "prosekit/core";
import { useState } from "react";
import { DiffViewer } from "@/components/prosekit/diff-viewer";
import Editor from "@/components/prosekit/editor";
import { useArticleView, useKbArticleVersion } from "./article-view";
import { useKnowledgeBaseContext } from "./knowledge-base-context";
import { RestoreVersionPopover } from "./knowledge-base-dialogs";

/** Panel header action on an old version: copy it into the draft (asks first), then open the draft. */
export function RestoreVersionButton({ version }: { version: number }) {
	const { setView, restoreVersion, hasUnpublishedEdits } = useArticleView();
	const [restoreOpen, setRestoreOpen] = useState(false);
	if (!restoreVersion) return null;
	return (
		<RestoreVersionPopover
			version={version}
			replacesEdits={hasUnpublishedEdits}
			open={restoreOpen}
			onOpenChange={setRestoreOpen}
			onConfirm={async () => {
				const ok = await restoreVersion(version);
				if (ok) setView({ kind: "draft" });
				return ok;
			}}
			trigger={
				<Button variant="primary" size="sm" className="h-6 w-fit gap-1 rounded-lg p-1 px-1.5 text-xs">
					<IconArrowBackUp className="size-3.5" />
					Restore
				</Button>
			}
		/>
	);
}

/**
 * One published version, opened from History (SAY-124): read-only, with what changed since the version before it
 * highlighted (ProseKit's commit diff via `DiffViewer`). Restore lives in the panel.
 */
export function ArticleVersionView({ articleId, version }: { articleId: string; version: number }) {
	const { organization } = useKnowledgeBaseContext();
	const current = useKbArticleVersion(organization.id, articleId, version);
	const previous = useKbArticleVersion(organization.id, articleId, version > 1 ? version - 1 : null);
	const content = current.data?.content as NodeJSON | undefined;
	const before = previous.data?.content as NodeJSON | undefined;
	const loading = current.isLoading || (version > 1 && previous.isLoading);

	if (loading || !content) return <div className="h-24 animate-pulse rounded-lg bg-muted/40" />;
	if (before) return <DiffViewer parentDoc={before} currentDoc={content} className="text-sm" />;
	return <Editor key={`version-${version}`} defaultContent={content} readonly={true} hideBlockHandle={true} />;
}

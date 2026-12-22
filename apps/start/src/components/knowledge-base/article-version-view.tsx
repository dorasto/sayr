import { Button } from "@repo/ui/components/button";
import { formatDateCompact } from "@repo/util";
import { IconArrowBackUp, IconX } from "@tabler/icons-react";
import type { NodeJSON } from "prosekit/core";
import { useState } from "react";
import { DiffViewer } from "@/components/prosekit/diff-viewer";
import Editor from "@/components/prosekit/editor";
import { useArticleView, useKbArticleHistory, useKbArticleVersion } from "./article-view";
import { KbActorLabel } from "./kb-activity-item";
import { useKnowledgeBaseContext } from "./knowledge-base-context";
import { RestoreVersionPopover } from "./knowledge-base-dialogs";

const LINE_BUTTON = "w-fit gap-1 text-xs p-1 h-auto rounded-lg bg-transparent";

/**
 * One published version, opened from History (SAY-124): read-only, with what changed since the version before it
 * highlighted (ProseKit's commit diff via `DiffViewer`), and Restore to copy it into the draft.
 */
export function ArticleVersionView({ articleId, version }: { articleId: string; version: number }) {
	const { organization } = useKnowledgeBaseContext();
	const { setView, restoreVersion, hasUnpublishedEdits } = useArticleView();
	const [restoreOpen, setRestoreOpen] = useState(false);
	const history = useKbArticleHistory(organization.id, articleId, "");
	const current = useKbArticleVersion(organization.id, articleId, version);
	const previous = useKbArticleVersion(organization.id, articleId, version > 1 ? version - 1 : null);
	const summary = history.data?.versions.find((v) => v.version === version);
	const publisher = organization.members.find((member) => member.user?.id === summary?.publishedBy)?.user ?? null;

	const content = current.data?.content as NodeJSON | undefined;
	const before = previous.data?.content as NodeJSON | undefined;
	const loading = current.isLoading || (version > 1 && previous.isLoading);

	return (
		<div className="flex flex-col gap-3">
			<div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
				<span className="flex items-center gap-1">
					Version {version}
					{summary?.publishedAt && <> · published {formatDateCompact(summary.publishedAt)}</>}
					{publisher && (
						<>
							{" "}
							by <KbActorLabel actor={publisher} />
						</>
					)}
					{version > 1 && <> · changes from version {version - 1}</>}
				</span>
				<span className="ml-auto flex items-center gap-1">
					{restoreVersion && (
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
								<Button variant="primary" size="sm" className={LINE_BUTTON}>
									<IconArrowBackUp className="size-3.5" />
									Restore to draft
								</Button>
							}
						/>
					)}
					<Button variant="primary" size="sm" className={LINE_BUTTON} onClick={() => setView({ kind: "live" })}>
						<IconX className="size-3.5" />
						Close
					</Button>
				</span>
			</div>
			{loading || !content ? (
				<div className="h-24 animate-pulse rounded-lg bg-muted/40" />
			) : before ? (
				<DiffViewer parentDoc={before} currentDoc={content} className="text-sm" />
			) : (
				<Editor key={`version-${version}`} defaultContent={content} readonly={true} hideBlockHandle={true} />
			)}
		</div>
	);
}

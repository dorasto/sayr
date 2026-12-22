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

/** Toolbar icon buttons, as the board toolbar's Filter and View options. */
export const TOOLBAR_ICON_BUTTON = "gap-2 h-6 w-6 p-1";

/**
 * Toolbar readout for an open version (left side, like the board's task count): number, when, who, and what it's
 * compared with.
 */
export function ArticleVersionSummary({ articleId, version }: { articleId: string; version: number }) {
	const { organization } = useKnowledgeBaseContext();
	const history = useKbArticleHistory(organization.id, articleId, "");
	const summary = history.data?.versions.find((v) => v.version === version);
	const publisher = organization.members.find((member) => member.user?.id === summary?.publishedBy)?.user ?? null;
	return (
		<span className="flex min-w-0 items-center gap-1 truncate text-xs text-muted-foreground">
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
	);
}

/** Toolbar actions for an open version: Restore into the draft, and Close. */
export function ArticleVersionActions({ version }: { version: number }) {
	const { setView, restoreVersion, hasUnpublishedEdits } = useArticleView();
	const [restoreOpen, setRestoreOpen] = useState(false);
	return (
		<>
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
						<Button
							variant={restoreOpen ? "secondary" : "ghost"}
							size="sm"
							aria-label="Restore to draft"
							tooltipText="Restore to draft"
							tooltipSide="bottom"
							className={TOOLBAR_ICON_BUTTON}
						>
							<IconArrowBackUp className="h-4 w-4" />
						</Button>
					}
				/>
			)}
			<Button
				variant="ghost"
				size="sm"
				aria-label="Close version"
				tooltipText="Close version"
				tooltipSide="bottom"
				className={TOOLBAR_ICON_BUTTON}
				onClick={() => setView({ kind: "live" })}
			>
				<IconX className="h-4 w-4" />
			</Button>
		</>
	);
}

/**
 * One published version, opened from History (SAY-124): read-only, with what changed since the version before it
 * highlighted (ProseKit's commit diff via `DiffViewer`). Its summary and Restore live in the page toolbar.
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

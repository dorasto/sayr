import { Button } from "@repo/ui/components/button";
import {
	ComboBox,
	ComboBoxContent,
	ComboBoxGroup,
	ComboBoxItem,
	ComboBoxList,
	ComboBoxTrigger,
	ComboBoxValue,
} from "@repo/ui/components/tomui/combo-box-unified";
import { formatDateCompact } from "@repo/util";
import { IconArrowRight } from "@tabler/icons-react";
import type { NodeJSON } from "prosekit/core";
import { DiffViewer } from "@/components/prosekit/diff-viewer";
import Editor from "@/components/prosekit/editor";
import { type ArticleSide, useArticleView, useKbArticleHistory, useKbArticleVersion } from "./article-view";

const EMPTY_DOC: NodeJSON = { type: "doc", content: [{ type: "paragraph" }] };
const FIELD_TRIGGER = "bg-transparent p-1 h-auto w-fit";

const sideKey = (side: ArticleSide) => String(side);
const parseSide = (value: string): ArticleSide => (value === "draft" || value === "published" ? value : Number(value));

/** The content of one side: the saved draft, the published article, or a version (fetched). */
function useSideContent(
	orgId: string,
	articleId: string,
	side: ArticleSide,
	draft: { content: NodeJSON | null; publishedContent: NodeJSON | null }
) {
	const version = useKbArticleVersion(orgId, articleId, typeof side === "number" ? side : null);
	if (side === "draft") return { content: draft.content ?? EMPTY_DOC, isLoading: false };
	if (side === "published") return { content: draft.publishedContent ?? EMPTY_DOC, isLoading: false };
	return { content: (version.data?.content as NodeJSON | undefined) ?? null, isLoading: version.isLoading };
}

/**
 * The article page's main area when it isn't the draft editor (SAY-123, SAY-124): the published article or one
 * version read-only, or a comparison of any two of draft / published / versions using the shared `DiffViewer`.
 */
export function ArticleVersionView({
	orgId,
	articleId,
	draft,
}: {
	orgId: string;
	articleId: string;
	draft: { content: NodeJSON | null; publishedContent: NodeJSON | null; publishedVersion: number };
}) {
	const { view, setView } = useArticleView();
	const history = useKbArticleHistory(orgId, articleId, "");
	const versions = history.data?.versions ?? [];

	const single: ArticleSide =
		view.kind === "version" ? view.version : view.kind === "published" ? "published" : "draft";
	const from: ArticleSide = view.kind === "compare" ? view.from : single;
	const to: ArticleSide = view.kind === "compare" ? view.to : single;
	const left = useSideContent(orgId, articleId, from, draft);
	const right = useSideContent(orgId, articleId, to, draft);

	const sideLabel = (side: ArticleSide) => {
		if (side === "draft") return "Draft";
		if (side === "published") return `Published (version ${draft.publishedVersion})`;
		const version = versions.find((v) => v.version === side);
		return version?.publishedAt ? `Version ${side} · ${formatDateCompact(version.publishedAt)}` : `Version ${side}`;
	};
	const options: ArticleSide[] = [
		"draft",
		...(draft.publishedContent ? (["published"] as const) : []),
		...versions.map((v) => v.version),
	];

	const sidePicker = (value: ArticleSide, onChange: (next: ArticleSide) => void) => (
		<ComboBox value={sideKey(value)} onValueChange={(next) => next && onChange(parseSide(next))}>
			<ComboBoxTrigger className={FIELD_TRIGGER}>
				<ComboBoxValue placeholder="Version">{sideLabel(value)}</ComboBoxValue>
			</ComboBoxTrigger>
			<ComboBoxContent>
				<ComboBoxList>
					<ComboBoxGroup>
						{options.map((option) => (
							<ComboBoxItem key={sideKey(option)} value={sideKey(option)}>
								{sideLabel(option)}
							</ComboBoxItem>
						))}
					</ComboBoxGroup>
				</ComboBoxList>
			</ComboBoxContent>
		</ComboBox>
	);

	if (view.kind === "compare") {
		return (
			<div className="flex flex-col gap-3">
				<div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
					{sidePicker(from, (next) => setView({ kind: "compare", from: next, to }))}
					<IconArrowRight className="size-3.5" />
					{sidePicker(to, (next) => setView({ kind: "compare", from, to: next }))}
				</div>
				{left.isLoading || right.isLoading || !left.content || !right.content ? (
					<div className="h-24 animate-pulse rounded-lg bg-muted/40" />
				) : (
					<DiffViewer parentDoc={left.content} currentDoc={right.content} className="text-sm" />
				)}
			</div>
		);
	}

	return (
		<div className="flex flex-col gap-3">
			{view.kind === "version" && (
				<div className="flex items-center gap-2 text-xs text-muted-foreground">
					<span>{sideLabel(view.version)}, read-only</span>
					<Button
						variant="primary"
						size="sm"
						className="w-fit text-xs p-1 h-auto rounded-lg bg-transparent"
						onClick={() => setView({ kind: "compare", from: view.version, to: "draft" })}
					>
						Compare with draft
					</Button>
				</div>
			)}
			{left.isLoading || !left.content ? (
				<div className="h-24 animate-pulse rounded-lg bg-muted/40" />
			) : (
				<Editor
					key={sideKey(single)}
					defaultContent={left.content}
					readonly={true}
					hideBlockHandle={true}
					placeholder="Nothing here yet"
				/>
			)}
		</div>
	);
}

import type { schema } from "@repo/database";
import {
	ComboBox,
	ComboBoxContent,
	ComboBoxEmpty,
	ComboBoxGroup,
	ComboBoxItem,
	ComboBoxList,
	ComboBoxSearch,
	ComboBoxTrigger,
} from "@repo/ui/components/tomui/combo-box-unified";
import { IconPlus, IconTag } from "@tabler/icons-react";
import { useState } from "react";
import { RenderLabel } from "@/components/tasks/shared/label";
import type { ArticleItem } from "./board/article-board-model";

interface KbArticleTagsProps {
	article: ArticleItem;
	tags: schema.kbTagType[];
	editable: boolean;
	/** Class for the "No tags" trigger, e.g. the sidebar field style. */
	triggerClassName?: string;
	onChange: (tagIds: string[]) => void;
	/** Set when the member can manage tags: typing a new name offers to create it. Returns the new tag's id. */
	onCreate?: (name: string) => Promise<string | null>;
}

/**
 * An article's knowledge base tags (SAY-121), shown and picked like a task's labels: chips with a remove button,
 * then a + that opens a searchable list. Only knowledge base tags are offered, never task labels.
 */
export function KbArticleTags({
	article,
	tags,
	editable,
	triggerClassName = "h-8 w-fit",
	onChange,
	onCreate,
}: KbArticleTagsProps) {
	const [search, setSearch] = useState("");
	const current = article.tags.map((tag) => tag.id);
	const trimmed = search.trim();
	const canCreate = !!onCreate && trimmed.length > 0 && !tags.some((t) => t.name === trimmed);

	const content = (
		<ComboBoxContent>
			<ComboBoxSearch placeholder="Search tags..." onValueChange={setSearch} />
			<ComboBoxList>
				<ComboBoxEmpty className={canCreate ? "p-1" : undefined}>
					{canCreate ? (
						<button
							type="button"
							className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
							onClick={async () => {
								const id = await onCreate?.(trimmed);
								if (id) {
									setSearch("");
									onChange([...current, id]);
								}
							}}
						>
							<IconPlus className="size-3.5" />
							Create "{trimmed}"
						</button>
					) : (
						"No tags found."
					)}
				</ComboBoxEmpty>
				<ComboBoxGroup>
					{tags.map((tag) => (
						<ComboBoxItem key={tag.id} value={tag.id} searchValue={tag.name}>
							<span
								className="h-2 w-2 shrink-0 rounded-full"
								style={{ backgroundColor: tag.color || "#cccccc" }}
							/>
							<span className="flex-1 ml-2">{tag.name}</span>
						</ComboBoxItem>
					))}
				</ComboBoxGroup>
			</ComboBoxList>
		</ComboBoxContent>
	);

	if (article.tags.length === 0) {
		return (
			<ComboBox values={current} onValuesChange={onChange}>
				<ComboBoxTrigger disabled={!editable} className={triggerClassName}>
					<div className="flex items-center gap-2 text-muted-foreground">
						<IconTag className="h-4 w-4 opacity-60" />
						<span>No tags</span>
					</div>
				</ComboBoxTrigger>
				{content}
			</ComboBox>
		);
	}

	return (
		<div className="flex flex-wrap items-center gap-2">
			{article.tags.map((tag) => (
				<RenderLabel
					key={tag.id}
					label={tag}
					showRemove={editable}
					onRemove={(tagId) => onChange(current.filter((id) => id !== tagId))}
				/>
			))}
			{editable && (
				<ComboBox values={current} onValuesChange={onChange}>
					<ComboBoxTrigger className="h-6 w-6 aspect-square p-0 justify-center">
						<IconPlus size={14} />
					</ComboBoxTrigger>
					{content}
				</ComboBox>
			)}
		</div>
	);
}

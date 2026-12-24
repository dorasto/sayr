import type { schema } from "@repo/database";
import { Button } from "@repo/ui/components/button";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@repo/ui/components/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import ColorPickerCustom from "@repo/ui/components/tomui/color-picker-custom";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { cn } from "@repo/ui/lib/utils";
import { IconDeviceFloppy, IconEye, IconEyeOff, IconTrash } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import RenderIcon from "@/components/generic/RenderIcon";
import type { KbTagInput } from "@/lib/fetches/knowledge-base";

const DEFAULT_COLOR = "#F59E0B";

interface KbTagRowProps {
	/** Unset for the "create" row at the top of the list. */
	tag?: schema.kbTagType;
	articleCount?: number;
	disabled?: boolean;
	/** Set when the plan doesn't allow private tags; the visibility toggle can't switch to private. */
	privateBlockedMessage?: string | null;
	onCreate?: (input: KbTagInput) => Promise<boolean>;
	onUpdate?: (tagId: string, input: KbTagInput) => Promise<boolean>;
	onDelete?: (tagId: string) => Promise<boolean>;
}

/**
 * One knowledge base tag in settings (SAY-121), laid out like a label row (organization/create-label.tsx): color,
 * public/private toggle, name, article count, then save or delete. Without `tag` it's the "create" row.
 */
export function KbTagRow({
	tag,
	articleCount = 0,
	disabled,
	privateBlockedMessage,
	onCreate,
	onUpdate,
	onDelete,
}: KbTagRowProps) {
	const [name, setName] = useState(tag?.name ?? "");
	const [color, setColor] = useState({ hsla: tag?.color ?? DEFAULT_COLOR, hex: tag?.color ?? DEFAULT_COLOR });
	const [visible, setVisible] = useState<"public" | "private">(tag?.visible ?? "public");
	const [busy, setBusy] = useState(false);
	const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

	useEffect(() => {
		if (!tag) return;
		setName(tag.name);
		setColor({ hsla: tag.color ?? DEFAULT_COLOR, hex: tag.color ?? DEFAULT_COLOR });
		setVisible(tag.visible);
	}, [tag]);

	const changed = !!tag && (name.trim() !== tag.name || color.hsla !== tag.color || visible !== tag.visible);
	const privateBlocked = !!privateBlockedMessage && visible === "public";

	const run = async (fn: () => Promise<boolean>) => {
		setBusy(true);
		const ok = await fn();
		setBusy(false);
		return ok;
	};

	const save = async () => {
		const input = { name: name.trim(), color: color.hsla, visible };
		if (!input.name) return;
		if (tag) {
			await run(() => onUpdate?.(tag.id, input) ?? Promise.resolve(false));
			return;
		}
		if (await run(() => onCreate?.(input) ?? Promise.resolve(false))) {
			setName("");
			setColor({ hsla: DEFAULT_COLOR, hex: DEFAULT_COLOR });
			setVisible("public");
		}
	};

	return (
		<div className="h-auto">
			<InputGroup className="h-auto bg-card border-transparent group/group flex items-center gap-1">
				<InputGroupAddon align="inline-start" className="h-full">
					<InputGroupButton
						disabled={disabled}
						render={
							<Popover modal>
								<PopoverTrigger
									disabled={disabled}
									render={
										<Button
											variant={"accent"}
											className="h-auto w-auto p-0 border-transparent rounded-lg overflow-hidden"
										>
											<RenderIcon
												iconName={"IconCircleFilled"}
												color={color.hsla}
												button
												className="size-8 [&_svg]:size-5"
											/>
										</Button>
									}
								/>
								<PopoverContent className="p-0 w-64">
									<div className="p-3">
										<ColorPickerCustom onChange={setColor} defaultValue={color.hex} height={100} />
									</div>
								</PopoverContent>
							</Popover>
						}
					/>
					<Tooltip>
						<TooltipTrigger
							render={
								<InputGroupButton
									size={"sm"}
									disabled={disabled || privateBlocked}
									className={cn(
										"h-8 aspect-square border",
										visible === "public" ? "border-transparent" : "bg-primary/10 border-primary/50"
									)}
									variant={"ghost"}
									onClick={() => setVisible(visible === "public" ? "private" : "public")}
								>
									{visible === "public" ? <IconEye /> : <IconEyeOff />}
								</InputGroupButton>
							}
						/>
						<TooltipContent side="right">
							{privateBlocked
								? privateBlockedMessage
								: visible === "public"
									? "Shown on your public knowledge base"
									: "Only members see this tag"}
						</TooltipContent>
					</Tooltip>
				</InputGroupAddon>
				<InputGroupInput
					className="hover:bg-accent focus-within:bg-accent h-8"
					placeholder={tag ? "Tag name" : "Create new tag"}
					value={name}
					maxLength={100}
					disabled={disabled}
					onChange={(event) => setName(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && (changed || !tag)) void save();
					}}
				/>
				<InputGroupAddon align="inline-end" className={cn(!tag && "invisible")}>
					<span className="text-xs text-muted-foreground px-2 tabular-nums">
						{articleCount} {articleCount === 1 ? "article" : "articles"}
					</span>
				</InputGroupAddon>
				<InputGroupAddon align="inline-end">
					{!tag ? (
						<InputGroupButton
							variant="ghost"
							className="h-full"
							disabled={disabled || busy || !name.trim()}
							onClick={() => void save()}
						>
							<IconDeviceFloppy />
						</InputGroupButton>
					) : changed ? (
						<InputGroupButton
							variant="ghost"
							className="h-full bg-success/30 hover:bg-success/50 rounded-lg"
							disabled={disabled || busy || !name.trim()}
							onClick={() => void save()}
						>
							<IconDeviceFloppy className="text-foreground" />
						</InputGroupButton>
					) : (
						<Popover open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
							<PopoverTrigger
								disabled={disabled}
								render={
									<InputGroupButton
										variant="ghost"
										className="h-full opacity-0 group-hover/group:opacity-100 transition-all"
									>
										<IconTrash />
									</InputGroupButton>
								}
							/>
							<PopoverContent className="p-4 w-60 flex flex-col gap-3 bg-card border border-muted shadow-md">
								<p className="text-sm text-muted-foreground">
									{articleCount > 0
										? `Delete this tag? It comes off ${articleCount} ${articleCount === 1 ? "article" : "articles"}; their content isn't changed.`
										: "Delete this tag?"}
								</p>
								<div className="flex justify-end gap-2">
									<Button variant="outline" size="sm" onClick={() => setConfirmDeleteOpen(false)}>
										Cancel
									</Button>
									<Button
										variant="destructive"
										size="sm"
										disabled={busy}
										onClick={async () => {
											if (await run(() => onDelete?.(tag.id) ?? Promise.resolve(false))) {
												setConfirmDeleteOpen(false);
											}
										}}
									>
										Delete
									</Button>
								</div>
							</PopoverContent>
						</Popover>
					)}
				</InputGroupAddon>
			</InputGroup>
		</div>
	);
}

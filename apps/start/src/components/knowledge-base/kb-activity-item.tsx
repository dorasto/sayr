import { Avatar, AvatarFallback } from "@repo/ui/components/avatar";
import { Label } from "@repo/ui/components/label";
import {
	TimelineHeader,
	TimelineIndicator,
	TimelineItem,
	TimelineSeparator,
	TimelineTitle,
} from "@repo/ui/components/tomui/timeline";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { cn } from "@repo/ui/lib/utils";
import { formatDateTime, formatDateTimeFromNow, getDisplayName } from "@repo/util";
import type { ReactNode } from "react";
import { InlineLabel } from "@/components/tasks/shared/inlinelabel";

export interface KbActor {
	name: string;
	displayName?: string | null;
	image?: string | null;
}

/** The person who did something, as the task timeline shows them. */
export function KbActorLabel({ actor }: { actor: KbActor | null | undefined }) {
	return (
		<InlineLabel
			className="text-muted-foreground hover:text-foreground"
			text={actor ? getDisplayName(actor) : "Someone"}
			image={actor?.image || ""}
		/>
	);
}

/**
 * One knowledge base history row. The same markup as the task timeline's activity rows (`TimelineItemWrapper` in
 * `components/tasks/task/timeline/base.tsx`, which only takes task timeline rows): an icon on the line, the text,
 * and a relative time with the full date on hover.
 */
export function KbActivityItem({
	icon: Icon,
	createdAt,
	showSeparator,
	onClick,
	selected,
	children,
}: {
	icon: React.ComponentType<{ size?: number }>;
	createdAt: Date | string | null;
	showSeparator: boolean;
	/** Makes the row's text a button (e.g. open a version). */
	onClick?: () => void;
	selected?: boolean;
	children: ReactNode;
}) {
	return (
		<TimelineItem
			step={2}
			className="group-data-[orientation=vertical]/timeline:not-last:pb-4 group-data-[orientation=vertical]/timeline:ms-10"
		>
			<TimelineHeader>
				{showSeparator && (
					<TimelineSeparator className="group-data-[orientation=vertical]/timeline:-left-4 group-data-[orientation=vertical]/timeline:h-[calc(100%-1.5rem-0.25rem)] group-data-[orientation=vertical]/timeline:translate-y-6.5" />
				)}
				<TimelineTitle className="mt-0.5">
					<Label variant={"description"} className="text-muted-foreground items-center flex flex-wrap gap-2">
						{onClick ? (
							<button
								type="button"
								onClick={onClick}
								className={cn("-mx-1 rounded-md px-1 text-left hover:bg-accent", selected && "bg-accent")}
							>
								{children}
							</button>
						) : (
							<span>{children}</span>
						)}
						{createdAt && (
							<>
								·
								<Tooltip>
									<TooltipTrigger
										render={
											<Label variant={"description"} className="text-muted-foreground">
												{formatDateTimeFromNow(createdAt)}
											</Label>
										}
									/>
									<TooltipContent side="top">{formatDateTime(createdAt)}</TooltipContent>
								</Tooltip>
							</>
						)}
					</Label>
				</TimelineTitle>
				<TimelineIndicator className="group-data-completed/timeline-item:bg-primary group-data-completed/timeline-item:text-muted-foreground flex size-6 items-center justify-center border-none group-data-[orientation=vertical]/timeline:-left-4 [&_svg]:text-foreground">
					<Avatar className={cn("h-6! w-6! rounded-full", "bg-accent text-muted-foreground")}>
						<AvatarFallback className="rounded-full bg-transparent">
							<Icon size={12} />
						</AvatarFallback>
					</Avatar>
				</TimelineIndicator>
			</TimelineHeader>
		</TimelineItem>
	);
}

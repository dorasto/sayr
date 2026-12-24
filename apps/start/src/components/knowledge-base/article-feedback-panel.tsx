import { Button } from "@repo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { cn } from "@repo/ui/lib/utils";
import { formatDateTime, formatDateTimeFromNow } from "@repo/util";
import { IconThumbDown, IconThumbUp, IconTrash } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { InlineLabel } from "@/components/tasks/shared/inlinelabel";
import { deleteKbFeedbackAction } from "@/lib/fetches/knowledge-base";
import { useKbArticleFeedback } from "./article-view";
import { KbActorLabel } from "./kb-activity-item";
import { useKnowledgeBaseContext } from "./knowledge-base-context";
import { RemoveFeedbackPopover } from "./knowledge-base-dialogs";
import { useKnowledgeBase, useSseClientId } from "./use-knowledge-base";

/**
 * The Feedback tab (SAY-128): the article's up and down totals, then each reader's vote, newest first, with their
 * message, who they are (or "Anonymous") and when. Members with vote moderation can remove one.
 */
export function ArticleFeedbackPanel({ articleId }: { articleId: string }) {
	const { organization, items, access } = useKnowledgeBaseContext();
	const queryClient = useQueryClient();
	const sseClientId = useSseClientId();
	const { setArticles } = useKnowledgeBase();
	const [removing, setRemoving] = useState<string | null>(null);
	const article = items.find((item) => item.id === articleId) ?? null;
	const votesKey = article ? `${article.votes.up}-${article.votes.down}` : "";
	const feedback = useKbArticleFeedback(organization.id, articleId, votesKey);
	if (!article) return null;

	const remove = async (feedbackId: string, direction: "up" | "down") => {
		const result = await deleteKbFeedbackAction(organization.id, feedbackId, sseClientId);
		if (!result.success) return false;
		// The server tells everyone else; this tab updates its own counts.
		setArticles((prev) =>
			prev.map((a) =>
				a.id === articleId ? { ...a, votes: { ...a.votes, [direction]: Math.max(0, a.votes[direction] - 1) } } : a
			)
		);
		await queryClient.invalidateQueries({ queryKey: feedback.queryKey });
		return true;
	};

	return (
		<div className="flex flex-col gap-2">
			<div className="flex items-center gap-3 p-1 text-xs">
				<span className="flex items-center gap-1.5">
					<IconThumbUp className="h-4 w-4 text-muted-foreground" />
					<span className="tabular-nums">{article.votes.up}</span>
				</span>
				<span className="flex items-center gap-1.5">
					<IconThumbDown className="h-4 w-4 text-muted-foreground" />
					<span className="tabular-nums">{article.votes.down}</span>
				</span>
			</div>

			{feedback.isLoading ? (
				<div className="h-16 animate-pulse rounded-lg bg-muted/40" />
			) : feedback.isError ? (
				<p className="p-1 text-xs text-muted-foreground">Couldn't load the feedback.</p>
			) : !feedback.data?.length ? (
				<p className="p-1 text-xs text-muted-foreground">No votes yet.</p>
			) : (
				<div className="flex flex-col gap-1">
					{feedback.data.map((item) => {
						const Icon = item.direction === "up" ? IconThumbUp : IconThumbDown;
						return (
							<div
								key={item.id}
								className="group/feedback flex flex-col gap-1 rounded-lg p-1 hover:bg-accent/50"
							>
								<div className="flex items-center gap-2 text-xs text-muted-foreground">
									<Icon className="h-4 w-4 shrink-0" />
									{item.user ? (
										<KbActorLabel actor={item.user} />
									) : (
										<InlineLabel className="text-muted-foreground" text="Anonymous" />
									)}
									{item.createdAt && (
										<Tooltip>
											<TooltipTrigger render={<span>{formatDateTimeFromNow(item.createdAt)}</span>} />
											<TooltipContent side="top">{formatDateTime(item.createdAt)}</TooltipContent>
										</Tooltip>
									)}
									{access.canModerateFeedback && (
										<RemoveFeedbackPopover
											open={removing === item.id}
											onOpenChange={(open) => setRemoving(open ? item.id : null)}
											onConfirm={() => remove(item.id, item.direction)}
											trigger={
												<Button
													variant="ghost"
													size="sm"
													aria-label="Remove this vote"
													className={cn(
														"ml-auto h-6 w-6 p-0 opacity-0 group-hover/feedback:opacity-100",
														removing === item.id && "opacity-100"
													)}
												>
													<IconTrash className="size-3.5" />
												</Button>
											}
										/>
									)}
								</div>
								{item.message && <p className="ps-6 text-xs whitespace-pre-wrap">{item.message}</p>}
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
}

import { Button } from "@repo/ui/components/button";
import { Textarea } from "@repo/ui/components/textarea";
import { cn } from "@repo/ui/lib/utils";
import { KB_FEEDBACK_MAX_LENGTH } from "@repo/util";
import { IconThumbDown, IconThumbUp } from "@tabler/icons-react";
import { useState } from "react";
import { usePublicOrganizationLayout } from "@/contexts/publicContextOrg";
import type { KbReaderVote } from "@/lib/fetches/kbFeedback";
import { useKbVote } from "./use-kb-vote";

interface KbArticleFeedbackProps {
	articleId: string;
}

const DIRECTIONS = [
	{ direction: "up", label: "Yes, this helped", Icon: IconThumbUp },
	{ direction: "down", label: "No, this didn't help", Icon: IconThumbDown },
] as const;

/**
 * "Was this helpful?" under a public article (SAY-128): thumbs up or down, then an optional message. Clicking the
 * chosen thumb again removes the vote. Readers never see counts; votes and messages show in the admin's Feedback tab.
 */
export function KbArticleFeedback({ articleId }: KbArticleFeedbackProps) {
	const { organization } = usePublicOrganizationLayout();
	const { current, loading, pending, vote } = useKbVote(organization.id, articleId);
	const [draft, setDraft] = useState("");

	const handleVote = (direction: KbReaderVote["direction"]) => {
		setDraft("");
		vote({ direction: current?.direction === direction ? null : direction });
	};

	const handleSend = async () => {
		if (!current || !draft.trim()) return;
		const saved = await vote({ direction: current.direction, message: draft });
		if (saved) setDraft("");
	};

	return (
		<section aria-label="Article feedback" className="mt-10 flex flex-col gap-3 border-border border-t pt-6">
			<div className="flex items-center gap-3">
				<span className="text-muted-foreground text-sm">Was this helpful?</span>
				<div className="ml-auto flex gap-1.5">
					{DIRECTIONS.map(({ direction, label, Icon }) => {
						const chosen = current?.direction === direction;
						return (
							<Button
								key={direction}
								variant="outline"
								className={cn(
									"size-8 rounded-lg p-0 text-muted-foreground",
									chosen &&
										"border-primary/40 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary"
								)}
								aria-label={label}
								aria-pressed={chosen}
								disabled={loading}
								onClick={() => handleVote(direction)}
							>
								<Icon className="size-4" />
							</Button>
						);
					})}
				</div>
			</div>

			{current &&
				(current.message ? (
					<p className="text-muted-foreground text-xs">Thanks for your feedback.</p>
				) : (
					<div className="flex flex-col gap-2">
						<Textarea
							value={draft}
							onChange={(e) => setDraft(e.target.value)}
							maxLength={KB_FEEDBACK_MAX_LENGTH}
							placeholder={
								current.direction === "down"
									? "Anything we could improve? (optional)"
									: "Anything to add? (optional)"
							}
							aria-label="Feedback message"
							className="min-h-16 resize-none rounded-lg bg-accent/50"
						/>
						<div className="flex items-center justify-end gap-3">
							<span className="text-muted-foreground text-xs">Thanks!</span>
							<Button size="sm" disabled={pending || !draft.trim()} onClick={handleSend}>
								Send
							</Button>
						</div>
					</div>
				))}
		</section>
	);
}

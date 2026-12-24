import { OpenInAdminButton } from "@/components/public/portal/ui/OpenInAdminButton";
import { VoteBox } from "@/components/public/portal/ui/VoteBox";
import { usePublicTask } from "@/contexts/ContextPublicOrgTask";
import { usePublicOrganizationLayout } from "@/contexts/publicContextOrg";

/**
 * The Details drawer's header actions, beside the close button: the vote chip, and for org members an icon button that
 * opens the post in the admin app.
 */
export function PublicTaskPanelHeaderActions() {
	const { organization } = usePublicOrganizationLayout();
	const { task, isMember, isVoted, voteCount, voteDisabled, handleVote } = usePublicTask();

	return (
		<>
			<VoteBox count={voteCount} voted={isVoted} disabled={voteDisabled} onToggle={handleVote} size="chip" />
			{isMember && <OpenInAdminButton path={`/${organization.id}/tasks/${task.shortId}`} />}
		</>
	);
}

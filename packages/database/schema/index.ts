import { createNotificationRelations, createNotificationSchema } from "@repo/notification";
import type { account, session, two_factor, verification } from "./auth";
import { user } from "./auth";
import type { blockedUserType } from "./blockedUser.schema";
import type { githubIssueType } from "./github_issue.schema";
import type { githubPullRequestType } from "./github_pull_request.schema";
import type { labelType as LabelTypeImport, labelType } from "./label.schema";
import type { OrganizationMemberType, TeamPermissions } from "./member.schema";
import { organization, type organizationType } from "./organization.schema";
import type { releaseType } from "./release.schema";
import type { releaseCommentType } from "./release_comment.schema";
import type { releaseStatusUpdateType } from "./release_status_update.schema";
import type { taskType } from "./task.schema";
import type { taskCommentType } from "./taskComment.schema";
import type { taskRelationType } from "./taskRelation.schema";
import type { issueTemplateType } from "./taskTemplate.schema";
import type { taskTimelineType } from "./taskTimeline.schema";

export * from "./apikey.schema";
export * from "./blockedUser.schema";
export * from "./category.schema";
export * from "./favourite.schema";
export * from "./github_branch_link.schema";
export * from "./github_installation.schema";
export * from "./github_installation_org.schema";
export * from "./github_issue.schema";
export * from "./github_pull_request.schema";
export * from "./github_repository.schema";
export * from "./integrations";
export * from "./invite.schema";
export * from "./jwt.schema";
export * from "./knowledgeBase.schema";
export * from "./label.schema";
export * from "./member.schema";
export * from "./oauth.schema";
export * from "./organization.schema";
export * from "./release.schema";
export * from "./release_comment.schema";
export * from "./release_comment_reaction.schema";
export * from "./release_status_update.schema";
export * from "./saveView.schema";
export * from "./task.schema";
export * from "./taskAssignee.schema";
export * from "./taskComment.schema";
export * from "./taskCommentHistory.schema";
export * from "./taskCommentReaction.schema";
export * from "./taskRelation.schema";
export * from "./taskTemplate.schema";
export * from "./taskTimeline.schema";
export * from "./taskVote.schema";
export interface NodeJSON {
	type: string;
	// biome-ignore lint/suspicious/noExplicitAny: <any>
	marks?: Array<{ type: string; attrs?: Record<string, any> }>;
	text?: string;
	content?: NodeJSON[];
	// biome-ignore lint/suspicious/noExplicitAny: <any>
	attrs?: Record<string, any>;
}

/**
 * Lightweight user data for display purposes (avatars, names, etc.)
 * Used for actor/createdBy/assignee relations throughout the app.
 * IMPORTANT: Keep in sync with userSummaryColumns in functions/index.ts
 */
export type UserSummary = {
	id: string;
	name: string;
	image: string | null;
	displayName?: string | null;
};

export interface MemberTeamInfo {
	id: string;
	memberId: string;
	teamId: string;
	team: {
		id: string;
		name: string;
		permissions: TeamPermissions;
	};
}

export interface OrganizationWithMembers extends organizationType {
	members: (OrganizationMemberType & { user: userType; teams?: MemberTeamInfo[] })[];
}
export type TaskWithLabels = Omit<taskType, "createdBy"> & {
	labels: labelType[];
	assignees: UserSummary[];
	createdBy?: UserSummary | null;
	organization?: { id: string; name: string; slug: string; logo: string | null; shortId: string };
	comments?: CommentsWithAuthor;
	githubIssue?: githubIssueType;
	githubPullRequest?: githubPullRequestType;
	description: NodeJSON;
	// Subtask hierarchy
	parentId?: string | null;
	parent?: TaskParentSummary | null;
	subtasks?: SubtaskSummary[];
	subtaskCount?: number;
	// Task relations (related, blocking, duplicate)
	relations?: TaskRelationWithTarget[];
};

/** Lightweight parent task info for display on subtasks */
export type TaskParentSummary = {
	id: string;
	shortId: number | null;
	title: string | null;
	status: string;
	visible?: taskType["visible"];
};

/** Lightweight subtask info for display on parent tasks */
export type SubtaskSummary = {
	id: string;
	shortId: number | null;
	title: string | null;
	status: string;
	priority: string;
	assignees: UserSummary[];
};

/** Task relation display type with computed direction */
export type TaskRelationWithTarget = {
	id: string;
	type: taskRelationType["type"];
	/** "source" = this task is the source; "target" = this task is the target */
	direction: "source" | "target";
	task: {
		id: string;
		shortId: number | null;
		title: string | null;
		status: string;
	};
	createdBy?: UserSummary | null;
};

export type CommentsWithAuthor = Array<
	Omit<taskCommentType, "createdBy"> & {
		createdBy: UserSummary | null;
		content: NodeJSON;
		parentId?: string | null;
		replyCount?: number;
	}
>;

export type taskTimelineWithActor = taskTimelineType & {
	visibility: "public" | "internal";
	actor?: UserSummary;
	updatedAt?: Date | null;
	reactions?: {
		total: number;
		reactions: Record<
			string,
			{
				count: number;
				users: string[];
			}
		>;
	};
	source: "sayr" | "github";
	externalAuthorLogin: string | null;
	externalAuthorUrl: string | null;
	externalCommentId: string | null;
	externalCommentUrl: string | null;
	externalIssueNumber: number | null;
	// Threading fields
	parentId?: string | null;
	replyCount?: number;
	latestReplyAuthor?: UserSummary | null;
	replyAuthors?: UserSummary[];
};

export type issueTemplateWithRelations = issueTemplateType & {
	labels: LabelTypeImport[];
	assignees: UserSummary[];
	category?: { id: string; name: string; color: string | null; icon: string | null } | null;
};

export type ReleaseWithTasks = Omit<releaseType, "createdBy"> & {
	tasks: TaskWithLabels[];
	createdBy?: UserSummary | null;
	lead?: UserSummary | null;
	labels: labelType[];
	githubPullRequests?: githubPullRequestType[];
	statusUpdates?: ReleaseStatusUpdateWithAuthor[];
	comments?: ReleaseCommentWithAuthor[];
};

export type ReleaseStatusUpdateWithAuthor = Omit<releaseStatusUpdateType, "authorId"> & {
	author?: UserSummary | null;
	comments?: ReleaseCommentWithAuthor[];
	commentCount?: number;
	commentAuthors?: UserSummary[];
};

export type ReleaseCommentWithAuthor = Omit<releaseCommentType, "createdBy"> & {
	createdBy?: UserSummary | null;
	content: NodeJSON;
	parentId?: string | null;
	replyCount?: number;
	reactions?: {
		total: number;
		reactions: Record<string, { count: number; users: string[] }>;
	};
};

/* -------------------------------------------------------------------------- */
/*                               Auth Types                                   */
/* -------------------------------------------------------------------------- */

export type userType = typeof user.$inferSelect;
export type sessionType = typeof session.$inferSelect;
export type accountType = typeof account.$inferSelect;
export type verificationType = typeof verification.$inferSelect;
export type twoFactorType = typeof two_factor.$inferInsert;

export type BlockedUserWithDetails = blockedUserType & {
	user: UserSummary;
	blockedByUser: UserSummary;
};

export const { notifications, notificationSettings } = createNotificationSchema({
	recipientId: () => user.id,
	actorId: () => user.id,
});

export const { notificationRelations, notificationSettingsRelations } = createNotificationRelations(
	{ notifications, notificationSettings },
	{
		recipientId: () => user.id,
		actorId: () => user.id,
		resourceId: () => organization.id,
	},
	{
		recipient: user,
		actor: user,
		resourceId: organization,
	}
);

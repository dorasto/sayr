// Re-export AI org types and helpers from @repo/util (browser-safe)
// Re-export the API key scope catalog from @repo/util (browser-safe).
// The drift guard that keeps these scopes locked to TeamPermissions lives
// below, next to the PermissionPath declaration.
export {
	ALL_API_KEY_SCOPES,
	API_KEY_SCOPE_PRESETS,
	API_KEY_SCOPES,
	type ApiKeyScope,
	type ApiKeyScopeRecord,
	type ApiKeyScopeResource,
	defaultOrgAiSettings,
	invalidScopes,
	isAiFeatureEnabled,
	isApiKeyScope,
	keyScopeAllows,
	type OrgAiRateLimit,
	type OrgAiSettings,
	parseScope,
	parseScopeRecord,
	recordToScopes,
	resolveOrgAiStatus,
	scopeDefinition,
	scopeGranted,
	scopesToRecord,
	scopeToPermissionPath,
} from "@repo/util";
export * as auth from "../schema/auth";
export * as schema from "../schema/index";

// Re-export team permissions types for convenience
export {
	defaultTeamPermissions,
	normalizeTeamPermissions,
	TEAM_PERMISSION_CATEGORIES,
	type TeamPermissions,
	teamPermissionGranted,
} from "../schema/member.schema";

// Re-export organization settings types for convenience
export {
	defaultOrganizationSettings,
	defaultPublicTaskFieldSettings,
	type OrganizationSettings,
	type PublicTaskFieldSettings,
} from "../schema/organization.schema";
export * from "./database";
export * from "./functions";

import {
	createDrizzleNotificationRepository,
	createNotificationClient,
	createNotificationProcessor,
} from "@repo/notification";
import type { API_KEY_SCOPES, OrgAiSettings } from "@repo/util";
import { and, eq } from "drizzle-orm";
import {
	defaultOrganizationSettings,
	defaultTeamPermissions as defaultPerms,
	member,
	memberTeam,
	notificationSettings,
	notifications,
	type OrganizationSettings,
	organization,
	type TeamPermissions,
	team,
} from "../schema";
import { user } from "../schema/auth";
import { TEAM_PERMISSION_CATEGORIES, teamPermissionGranted } from "../schema/member.schema";
import { db } from "./database";
export { createNotificationClient };
/** Full admin permissions - all flags set to true (for platform admins) */
const fullPermissions: TeamPermissions = {
	admin: {
		administrator: true,
		manageMembers: true,
		manageTeams: true,
		billing: true,
	},
	content: {
		manageCategories: true,
		manageLabels: true,
		manageViews: true,
		manageReleases: true,
	},
	tasks: {
		create: true,
		editAny: true,
		deleteAny: true,
		assign: true,
		changeStatus: true,
		changePriority: true,
	},
	moderation: {
		manageComments: true,
		approveSubmissions: true,
		manageVotes: true,
	},
	knowledgeBase: {
		manage: true,
		manageCollections: true,
		manageTags: true,
		editDrafts: true,
		publishDrafts: true,
	},
};

/**
 * Checks if a user is a platform-level admin (god mode).
 * Platform admins bypass all org-level permission checks.
 */
export async function isPlatformAdmin(userId: string): Promise<boolean> {
	const [u] = await db.select({ role: user.role }).from(user).where(eq(user.id, userId));
	return u?.role === "admin" || u?.role === "system";
}

/**
 * Permission path type for nested permission structure.
 * E.g., "admin.administrator", "tasks.create", "moderation.manageComments"
 *
 * Exported (not just used internally) so callers checking a value that
 * originated as an API key scope's mapped permission — see
 * `scopeToPermissionPath` in `@repo/util` and the drift guard just below —
 * can assert it against the real type instead of casting through `any`/`never`.
 */
export type PermissionPath =
	| `admin.${keyof TeamPermissions["admin"]}`
	| `content.${keyof TeamPermissions["content"]}`
	| `tasks.${keyof TeamPermissions["tasks"]}`
	| `moderation.${keyof TeamPermissions["moderation"]}`
	| `knowledgeBase.${keyof TeamPermissions["knowledgeBase"]}`
	| "members";

/**
 * Compile-time drift guard between the API key scope catalog (@repo/util, which
 * cannot import from here without a cycle) and this permission model.
 *
 * Every scope declares the `permission` it maps to. If someone adds a scope
 * whose permission isn't a real `PermissionPath` — or renames a `TeamPermissions`
 * flag out from under one — `pnpm check-types` fails here instead of the scope
 * silently authorizing nothing at runtime.
 */
type PermissionOf<T> = T extends { permission: infer P } ? P : never;

type ApiKeyScopePermissionValues = {
	[R in keyof typeof API_KEY_SCOPES]: PermissionOf<(typeof API_KEY_SCOPES)[R][keyof (typeof API_KEY_SCOPES)[R]]>;
}[keyof typeof API_KEY_SCOPES];

type AssertIsPermissionPath<T extends PermissionPath> = T;
// Exported so `noUnusedLocals` doesn't flag it — the type is load-bearing even
// though nothing consumes its value.
export type ApiKeyScopeDriftGuard = AssertIsPermissionPath<ApiKeyScopePermissionValues>;

/**
 * Determines whether a user has a specific organization-level permission.
 *
 * - Platform admins (user.role === 'admin') have god mode and bypass all checks.
 * - Evaluates across all teams the member belongs to within the org.
 * - "Administrator" grants full access to all permissions.
 * - Applies "most permissive wins" logic for shared roles.
 *
 * @param permPath - Dot-notation path like "admin.manageMembers" or "tasks.create"
 */
export async function hasOrgPermission(userId: string, orgId: string, permPath: PermissionPath): Promise<boolean> {
	// 0️⃣ Platform admin = god mode, bypass all checks
	if (await isPlatformAdmin(userId)) {
		return true;
	}

	// Organization creator = full access
	const [org] = await db
		.select({ createdBy: organization.createdBy })
		.from(organization)
		.where(and(eq(organization.id, orgId), eq(organization.createdBy, userId)))
		.limit(1);

	if (org?.createdBy === userId) {
		return true;
	}

	// 1️⃣ Find membership for this org
	const [m] = await db
		.select({ id: member.id })
		.from(member)
		.where(and(eq(member.userId, userId), eq(member.organizationId, orgId)));

	if (!m) return false;

	// ✅ Handle simple membership permission
	if (permPath === "members") {
		return true;
	}

	// 2️⃣ + 3️⃣ Pull the permission JSONs of this member's teams — only teams
	// that belong to this org, so a stray cross-org member_team row can never
	// grant permissions here.
	const teamsPerms = await db
		.select({ permissions: team.permissions })
		.from(memberTeam)
		.innerJoin(team, eq(team.id, memberTeam.teamId))
		.where(and(eq(memberTeam.memberId, m.id), eq(team.organizationId, orgId)));

	if (!teamsPerms.length) {
		// Member exists but has no teams — fall back to default permissions
		// so they can still perform basic actions (create tasks, change status/priority)
		const [category, key] = permPath.split(".") as [string, string];
		return teamPermissionGranted(defaultPerms, category, key);
	}

	// 4️⃣ Administrator = full access override
	const isAdmin = teamsPerms.some((t) => t.permissions?.admin?.administrator);
	if (isAdmin) return true;

	// 5️⃣ Parse the permission path and check (including implied flags, e.g. knowledgeBase.manage)
	const [category, key] = permPath.split(".") as [string, string];
	return teamsPerms.some((t) => teamPermissionGranted(t.permissions, category, key));
}

type PublicAccessCheck = "enablePublicPage" | "publicActions" | "both";

export async function canPublicAccessOrg(orgId: string, check: PublicAccessCheck = "both"): Promise<boolean> {
	const result = await db
		.select({
			settings: organization.settings,
		})
		.from(organization)
		.where(eq(organization.id, orgId))
		.limit(1);

	if (!result.length) return false;

	const { enablePublicPage, publicActions } = result[0]?.settings || defaultOrganizationSettings;

	switch (check) {
		case "enablePublicPage":
			return !!enablePublicPage;

		case "publicActions":
			return !!publicActions;

		case "both":
		default:
			return !!enablePublicPage && !!publicActions;
	}
}

/**
 * Builds a merged, organization-scoped permission object for a given user.
 *
 * - Platform admins (user.role === 'admin') get all permissions (god mode).
 * - Merges all team permissions belonging to the user's org membership.
 * - "Administrator" = full access to **all** permissions.
 * - "Most permissive wins" = any true flag across teams stays true.
 */
export async function getOrgPermissions(userId: string, orgId: string): Promise<TeamPermissions> {
	// 0️⃣ Platform admin = god mode, return full permissions
	if (await isPlatformAdmin(userId)) {
		return { ...fullPermissions };
	}
	// Organization creator = full access
	const org = await db
		.select({ createdBy: organization.createdBy })
		.from(organization)
		.where(eq(organization.id, orgId))
		.limit(1);

	if (org[0]?.createdBy === userId) {
		return { ...fullPermissions };
	}
	// 1️⃣ Find membership for this org
	const [m] = await db
		.select({ id: member.id })
		.from(member)
		.where(and(eq(member.userId, userId), eq(member.organizationId, orgId)));

	if (!m) return { ...defaultPerms };

	// 2️⃣ Fetch permissions of this member's teams — only teams belonging to this org, so a
	// cross-org memberTeam row can never grant permissions here (mirrors hasOrgPermission).
	const teamsPerms = await db
		.select({ permissions: team.permissions })
		.from(memberTeam)
		.innerJoin(team, eq(team.id, memberTeam.teamId))
		.where(and(eq(memberTeam.memberId, m.id), eq(team.organizationId, orgId)));

	if (!teamsPerms.length) return { ...defaultPerms };

	// 4️⃣ Check for admin flag
	const isAdmin = teamsPerms.some((t) => (t.permissions as TeamPermissions | null)?.admin?.administrator === true);

	// 5️⃣ Merge all permissions (most permissive wins)
	const combined: TeamPermissions = JSON.parse(JSON.stringify(defaultPerms));

	for (const { permissions } of teamsPerms) {
		// Merge each category, including implied flags (knowledgeBase.manage grants the rest of knowledgeBase)
		for (const category of TEAM_PERMISSION_CATEGORIES) {
			for (const key of Object.keys(combined[category])) {
				if (teamPermissionGranted(permissions, category, key)) {
					(combined[category] as Record<string, boolean>)[key] = true;
				}
			}
		}
	}

	// 6️⃣ If any team is admin, mark *all* permissions true
	if (isAdmin) {
		for (const category of TEAM_PERMISSION_CATEGORIES) {
			for (const key of Object.keys(combined[category])) {
				(combined[category] as Record<string, boolean>)[key] = true;
			}
		}
	}

	return combined;
}

export const NotificationHelper = createDrizzleNotificationRepository({
	db,
	schema: { notifications, notificationSettings },
});
export const processNotificationCreate = createNotificationProcessor(NotificationHelper, async (notification, job) => {
	const apiUrl =
		process.env.APP_ENV === "development" ? "http://localhost:5468/api/internal" : "http://backend:5468/api/internal";

	const internalSecret = process.env.INTERNAL_SECRET;

	if (!internalSecret) {
		throw new Error("INTERNAL_SECRET is not configured");
	}

	const response = await fetch(`${apiUrl}/v1/console/create-notification`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Cookie: `sayr_internal=${internalSecret}`,
			"user-agent": "Sayr-Worker/1.0",
			"x-internal-secret": internalSecret,
			"x-internal-service": "sayr-worker",
			"x-internal-timestamp": new Date().toISOString(),
		},
		body: JSON.stringify({
			id: notification.id,
			type: job.payload.type,
			recipientId: job.payload.recipientId,
			actorId: job.payload.actorId ?? null,
			scopeType: job.payload.scopeType ?? null,
			scopeId: job.payload.scopeId ?? null,
			resourceType: job.payload.resourceType ?? null,
			resourceId: job.payload.resourceId ?? null,
			data: job.payload.data,
		}),
	});

	if (!response.ok) {
		const responseText = await response.text();

		throw new Error(
			`Failed to publish notification ${notification.id}. ` +
				`Status: ${response.status}. ` +
				`Response: ${responseText}`
		);
	}
});

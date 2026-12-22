import { describe, expect, it } from "bun:test";
import {
	defaultTeamPermissions,
	normalizeTeamPermissions,
	TEAM_PERMISSION_CATEGORIES,
	teamPermissionGranted,
} from "../../schema/member.schema";

/** A team saved before the knowledge base existed: no `knowledgeBase` group at all. */
const legacyTeam = {
	admin: { administrator: false, manageMembers: true, manageTeams: false, billing: false },
	content: { manageCategories: true, manageLabels: true, manageViews: false, manageReleases: true },
	tasks: { create: true, editAny: true, deleteAny: false, assign: true, changeStatus: true, changePriority: true },
	moderation: { manageComments: true, approveSubmissions: false, manageVotes: false },
};

const KB_FLAGS = ["manageCollections", "manageTags", "editDrafts", "publishDrafts"] as const;

describe("normalizeTeamPermissions", () => {
	it("gives teams saved before the knowledge base no knowledge base access", () => {
		const perms = normalizeTeamPermissions(legacyTeam);
		expect(perms.knowledgeBase).toEqual(defaultTeamPermissions.knowledgeBase);
		expect(Object.values(perms.knowledgeBase).every((v) => v === false)).toBe(true);
	});

	it("keeps everything an existing team already had", () => {
		const perms = normalizeTeamPermissions(legacyTeam);
		for (const category of ["admin", "content", "tasks", "moderation"] as const) {
			expect(perms[category]).toEqual(legacyTeam[category]);
		}
	});

	it("drops unknown categories, unknown flags and non-boolean values", () => {
		const perms = normalizeTeamPermissions({
			...legacyTeam,
			superuser: { everything: true },
			knowledgeBase: { publishDrafts: "yes", editDrafts: true, deleteEverything: true },
		}) as unknown as Record<string, Record<string, unknown>>;
		expect(perms.superuser).toBeUndefined();
		expect(perms.knowledgeBase?.deleteEverything).toBeUndefined();
		expect(perms.knowledgeBase?.publishDrafts).toBe(false);
		expect(perms.knowledgeBase?.editDrafts).toBe(true);
	});

	it("returns the defaults for null or garbage", () => {
		expect(normalizeTeamPermissions(null)).toEqual(defaultTeamPermissions);
		expect(normalizeTeamPermissions("admin")).toEqual(defaultTeamPermissions);
	});

	it("covers every category", () => {
		expect(Object.keys(normalizeTeamPermissions({}))).toEqual([...TEAM_PERMISSION_CATEGORIES]);
	});
});

describe("teamPermissionGranted", () => {
	it("someone who can edit drafts but not publish cannot publish", () => {
		const editor = { ...legacyTeam, knowledgeBase: { ...defaultTeamPermissions.knowledgeBase, editDrafts: true } };
		expect(teamPermissionGranted(editor, "knowledgeBase", "editDrafts")).toBe(true);
		expect(teamPermissionGranted(editor, "knowledgeBase", "publishDrafts")).toBe(false);
	});

	it("manage knowledge base grants every knowledge base flag", () => {
		const manager = { ...legacyTeam, knowledgeBase: { ...defaultTeamPermissions.knowledgeBase, manage: true } };
		for (const key of KB_FLAGS) expect(teamPermissionGranted(manager, "knowledgeBase", key)).toBe(true);
	});

	it("manage knowledge base grants nothing outside the knowledge base", () => {
		const manager = normalizeTeamPermissions({ knowledgeBase: { manage: true } });
		expect(teamPermissionGranted(manager, "content", "manageReleases")).toBe(false);
		expect(teamPermissionGranted(manager, "admin", "manageTeams")).toBe(false);
	});

	it("existing teams keep their other permissions and get no knowledge base access", () => {
		expect(teamPermissionGranted(legacyTeam, "tasks", "editAny")).toBe(true);
		expect(teamPermissionGranted(legacyTeam, "content", "manageReleases")).toBe(true);
		expect(teamPermissionGranted(legacyTeam, "knowledgeBase", "manage")).toBe(false);
		for (const key of KB_FLAGS) expect(teamPermissionGranted(legacyTeam, "knowledgeBase", key)).toBe(false);
	});

	it("unknown categories and flags are never granted", () => {
		const manager = normalizeTeamPermissions({ knowledgeBase: { manage: true } });
		expect(teamPermissionGranted(manager, "knowledgeBase", "deleteEverything")).toBe(false);
		expect(teamPermissionGranted(manager, "superuser", "everything")).toBe(false);
	});
});

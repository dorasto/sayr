import { describe, expect, it } from "vitest";
import {
	ALL_API_KEY_SCOPES,
	API_KEY_SCOPE_PRESETS,
	API_KEY_SCOPES,
	invalidScopes,
	isApiKeyScope,
	keyScopeAllows,
	parseScope,
	parseScopeRecord,
	recordToScopes,
	scopeGranted,
	scopesToRecord,
	scopeToPermissionPath,
} from "./api-scopes";

describe("isApiKeyScope / parseScope", () => {
	it("accepts every scope actually in the catalog", () => {
		for (const scope of ALL_API_KEY_SCOPES) {
			expect(isApiKeyScope(scope)).toBe(true);
		}
	});

	it("rejects unknown scopes", () => {
		expect(isApiKeyScope("tasks.deleteAll")).toBe(false);
		expect(isApiKeyScope("admin.manageMembers")).toBe(false);
		expect(isApiKeyScope("")).toBe(false);
	});

	it("never exposes an admin.* scope, even if someone adds one to the catalog shape", () => {
		// Regression guard for the exact security property this catalog exists to
		// enforce — see API_KEY_SCOPES's doc comment.
		expect(Object.keys(API_KEY_SCOPES)).not.toContain("admin");
		expect(ALL_API_KEY_SCOPES.some((s) => s.startsWith("admin."))).toBe(false);
	});

	it("parseScope splits a valid scope into resource/action", () => {
		expect(parseScope("tasks.create")).toEqual({ resource: "tasks", action: "create" });
	});

	it("parseScope returns null for an unknown scope", () => {
		expect(parseScope("tasks.nonexistent")).toBeNull();
	});
});

describe("invalidScopes", () => {
	it("returns only the entries not in the catalog", () => {
		expect(invalidScopes(["tasks.create", "bogus.scope", "tasks.read"])).toEqual(["bogus.scope"]);
	});

	it("returns an empty array when everything is valid", () => {
		expect(invalidScopes(["tasks.create", "tasks.read"])).toEqual([]);
	});
});

describe("scopeToPermissionPath", () => {
	it("maps a scope to its underlying org permission", () => {
		expect(scopeToPermissionPath("tasks.create")).toBe("tasks.create");
		// tasks.comment deliberately maps to the lower "members" bar, not its own
		// permission path — see the catalog's own comment on why.
		expect(scopeToPermissionPath("tasks.comment")).toBe("members");
		expect(scopeToPermissionPath("tasks.read")).toBe("members");
	});

	it("maps content.manageReleases to the team permission of the same name", () => {
		// Release writes are gated by BOTH the scope and the owner's real team
		// permission, so the mapped path must be the exact permission the web
		// router checks (`content.manageReleases`), not the lower "members" bar.
		expect(scopeToPermissionPath("content.manageReleases")).toBe("content.manageReleases");
	});
});

describe("API_KEY_SCOPE_PRESETS", () => {
	const preset = (id: string) => {
		const found = API_KEY_SCOPE_PRESETS.find((p) => p.id === id);
		if (!found) throw new Error(`Missing preset: ${id}`);
		return found;
	};

	it("only contains scopes that exist in the catalog", () => {
		for (const p of API_KEY_SCOPE_PRESETS) {
			expect(invalidScopes(p.scopes)).toEqual([]);
		}
	});

	it("full-access covers every scope in the catalog", () => {
		expect([...preset("full-access").scopes].sort()).toEqual([...ALL_API_KEY_SCOPES].sort());
	});

	it("read-only grants only tasks.read", () => {
		expect(preset("read-only").scopes).toEqual(["tasks.read"]);
	});

	it("task-management deliberately excludes release writes", () => {
		expect(preset("task-management").scopes).not.toContain("content.manageReleases");
	});
});

describe("scopesToRecord / recordToScopes round-trip", () => {
	it("round-trips a valid scope list", () => {
		const scopes: Parameters<typeof scopesToRecord>[0] = ["tasks.create", "tasks.comment", "content.manageLabels"];
		const record = scopesToRecord(scopes);
		expect(record).toEqual({ tasks: ["create", "comment"], content: ["manageLabels"] });
		expect(recordToScopes(record).sort()).toEqual([...scopes].sort());
	});

	it("drops unknown scopes rather than passing them through", () => {
		const record = scopesToRecord(["tasks.create", "not.a.real.scope", "bogus"]);
		expect(record).toEqual({ tasks: ["create"] });
	});

	it("recordToScopes drops unknown resource/action pairs instead of widening access", () => {
		expect(recordToScopes({ tasks: ["create", "haxx0r"], admin: ["manageMembers"] })).toEqual(["tasks.create"]);
	});

	it("recordToScopes tolerates malformed input without throwing", () => {
		expect(recordToScopes(null)).toEqual([]);
		expect(recordToScopes(undefined)).toEqual([]);
		// biome-ignore lint/suspicious/noExplicitAny: intentionally malformed input for the test
		expect(recordToScopes({ tasks: "create" } as any)).toEqual([]);
	});
});

describe("keyScopeAllows", () => {
	it("allows a scope actually present in the record", () => {
		expect(keyScopeAllows({ tasks: ["create", "comment"] }, "tasks.create")).toBe(true);
	});

	it("denies a scope not present in the record", () => {
		expect(keyScopeAllows({ tasks: ["comment"] }, "tasks.create")).toBe(false);
	});

	it("denies everything when the record is null or missing — null must never mean unrestricted", () => {
		expect(keyScopeAllows(null, "tasks.create")).toBe(false);
		expect(keyScopeAllows(undefined, "tasks.create")).toBe(false);
	});

	it("denies a resource bucket that isn't an array", () => {
		// biome-ignore lint/suspicious/noExplicitAny: intentionally malformed input for the test
		expect(keyScopeAllows({ tasks: "create" } as any, "tasks.create")).toBe(false);
	});
});

describe("knowledge base scopes (SAY-118)", () => {
	it("maps every knowledge base scope to its own permission, and read to membership", () => {
		expect(scopeToPermissionPath("knowledgeBase.read")).toBe("members");
		for (const action of ["manage", "manageCollections", "manageTags", "editDrafts", "publishDrafts"] as const) {
			expect(scopeToPermissionPath(`knowledgeBase.${action}`)).toBe(`knowledgeBase.${action}`);
		}
	});

	it("manage implies the other knowledge base write scopes", () => {
		for (const scope of [
			"knowledgeBase.manageCollections",
			"knowledgeBase.manageTags",
			"knowledgeBase.editDrafts",
			"knowledgeBase.publishDrafts",
		] as const) {
			expect(scopeGranted(["knowledgeBase.manage"], scope)).toBe(true);
			expect(keyScopeAllows({ knowledgeBase: ["manage"] }, scope)).toBe(true);
		}
	});

	it("manage does not imply read, and nothing else implies manage", () => {
		expect(scopeGranted(["knowledgeBase.manage"], "knowledgeBase.read")).toBe(false);
		expect(scopeGranted(["knowledgeBase.publishDrafts", "knowledgeBase.editDrafts"], "knowledgeBase.manage")).toBe(
			false
		);
	});

	it("editing drafts does not allow publishing", () => {
		expect(scopeGranted(["knowledgeBase.editDrafts"], "knowledgeBase.publishDrafts")).toBe(false);
		expect(keyScopeAllows({ knowledgeBase: ["editDrafts"] }, "knowledgeBase.publishDrafts")).toBe(false);
	});

	it("ignores unknown granted scopes", () => {
		expect(scopeGranted(["knowledgeBase.everything"], "knowledgeBase.publishDrafts")).toBe(false);
	});
});

describe("parseScopeRecord", () => {
	it("parses a well-formed JSON permissions string", () => {
		expect(parseScopeRecord('{"tasks":["create","read"]}')).toEqual({ tasks: ["create", "read"] });
	});

	it("returns null for empty/missing input", () => {
		expect(parseScopeRecord(null)).toBeNull();
		expect(parseScopeRecord(undefined)).toBeNull();
		expect(parseScopeRecord("")).toBeNull();
	});

	it("returns null (never throws) on malformed JSON — a corrupt column must grant nothing", () => {
		expect(parseScopeRecord("{not valid json")).toBeNull();
	});

	it("returns null for a JSON value that isn't a plain object", () => {
		expect(parseScopeRecord("[1,2,3]")).toBeNull();
		expect(parseScopeRecord('"just a string"')).toBeNull();
		expect(parseScopeRecord("42")).toBeNull();
	});
});

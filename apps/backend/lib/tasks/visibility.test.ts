import { describe, expect, it } from "bun:test";
import { resolveNewTaskVisibility } from "./visibility";

describe("resolveNewTaskVisibility", () => {
	it("is private unless public is asked for", () => {
		expect(resolveNewTaskVisibility(undefined, true)).toBe("private");
		expect(resolveNewTaskVisibility(null, true)).toBe("private");
		expect(resolveNewTaskVisibility("private", true)).toBe("private");
		expect(resolveNewTaskVisibility("PUBLIC", true)).toBe("private");
		expect(resolveNewTaskVisibility("public", true)).toBe("public");
	});

	it("is always private while the organization's public page is off", () => {
		expect(resolveNewTaskVisibility("public", false)).toBe("private");
		expect(resolveNewTaskVisibility(undefined, false)).toBe("private");
	});
});

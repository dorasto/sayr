import { describe, expect, it } from "vitest";
import { extractTaskReferences, taskKeyFromBranch } from "./task-references";

describe("extractTaskReferences", () => {
	it("reads keyword + number forms", () => {
		expect(extractTaskReferences("Ref 12")).toEqual([{ keyword: "Ref", taskKey: 12 }]);
		expect(extractTaskReferences("ref #12")).toEqual([{ keyword: "Ref", taskKey: 12 }]);
		expect(extractTaskReferences("Fixes: 7")).toEqual([{ keyword: "Fixes", taskKey: 7 }]);
		expect(extractTaskReferences("Sayr 42", "SAY")).toEqual([{ keyword: "Sayr", taskKey: 42 }]);
		expect(extractTaskReferences("Blocked by #3")).toEqual([{ keyword: "Blocked by", taskKey: 3 }]);
	});

	it("reads keyword + task key with the org's prefix", () => {
		expect(extractTaskReferences("Ref SAY-118", "SAY")).toEqual([{ keyword: "Ref", taskKey: 118 }]);
		expect(extractTaskReferences("closes say-118", "SAY")).toEqual([{ keyword: "Closes", taskKey: 118 }]);
	});

	it("treats a bare task key as a link", () => {
		expect(extractTaskReferences("Add dark mode (SAY-118)", "SAY")).toEqual([{ keyword: "Ref", taskKey: 118 }]);
		expect(extractTaskReferences("SAY-1 and SAY-2", "SAY")).toEqual([
			{ keyword: "Ref", taskKey: 1 },
			{ keyword: "Ref", taskKey: 2 },
		]);
	});

	it("does not double-count a key that follows a keyword", () => {
		expect(extractTaskReferences("Fixes SAY-5", "SAY")).toEqual([{ keyword: "Fixes", taskKey: 5 }]);
	});

	it("ignores other prefixes and keys without a known prefix", () => {
		expect(extractTaskReferences("Ref ABC-118", "SAY")).toEqual([]);
		expect(extractTaskReferences("ABC-118", "SAY")).toEqual([]);
		expect(extractTaskReferences("SAY-118")).toEqual([]);
		expect(extractTaskReferences("Ref SAY-118")).toEqual([]);
	});

	it("ignores keys inside paths, URLs and words", () => {
		expect(extractTaskReferences("see feature/SAY-12-foo", "SAY")).toEqual([]);
		expect(extractTaskReferences("https://example.com/SAY-12", "SAY")).toEqual([]);
		expect(extractTaskReferences("ESSAY-12", "SAY")).toEqual([]);
		expect(extractTaskReferences("SAY-12abc", "SAY")).toEqual([]);
	});

	it("keeps text order across forms", () => {
		expect(extractTaskReferences("SAY-3 first, then Fixes 4 and Ref SAY-5", "SAY")).toEqual([
			{ keyword: "Ref", taskKey: 3 },
			{ keyword: "Fixes", taskKey: 4 },
			{ keyword: "Ref", taskKey: 5 },
		]);
	});

	it("escapes regex characters in the prefix", () => {
		expect(extractTaskReferences("A.B-4 AxB-5", "A.B")).toEqual([{ keyword: "Ref", taskKey: 4 }]);
	});
});

describe("taskKeyFromBranch", () => {
	it("finds the key with or without a separator", () => {
		expect(taskKeyFromBranch("SAY-118", "SAY")).toBe(118);
		expect(taskKeyFromBranch("say118", "SAY")).toBe(118);
		expect(taskKeyFromBranch("feature/SAY_12-dark-mode", "SAY")).toBe(12);
		expect(taskKeyFromBranch("fix-SAY-9", "SAY")).toBe(9);
	});

	it("returns null without a match or prefix", () => {
		expect(taskKeyFromBranch("main", "SAY")).toBeNull();
		expect(taskKeyFromBranch("ABC-12", "SAY")).toBeNull();
		expect(taskKeyFromBranch("SAY-12", null)).toBeNull();
		expect(taskKeyFromBranch("release/v0.11.0", "SAY")).toBeNull();
	});
});

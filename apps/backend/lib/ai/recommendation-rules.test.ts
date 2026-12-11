import { describe, expect, test } from "bun:test";
import {
	buildFrequencyEvidence,
	canSuggestLabel,
	isOpenRelease,
	isRelationPossible,
	mentionsPerson,
	optionRef,
	resolveOption,
	scoreOverlap,
	tokenize,
	uniqueIds,
} from "./recommendation-rules";

describe("recommendation rules", () => {
	test("resolves option references and ignores made-up or repeated ones", () => {
		const options = [{ id: "a" }, { id: "b" }];
		const refs = [optionRef("L", 1), "L2", "L3", "T1", "", null];
		expect(uniqueIds(refs.map((ref) => resolveOption("L", ref, options)))).toEqual(["b"]);
		expect(resolveOption("L", "L1", options)).toEqual({ id: "a" });
	});

	test("only offers people the task names", () => {
		expect(mentionsPerson("Ask Jane Doe, or @trent", ["Trent"])).toBe(true);
		expect(mentionsPerson("Ask Jane Doe, or @trent", [null, "jane doe"])).toBe(true);
		expect(mentionsPerson("Build the trentino page", ["Trent"])).toBe(false);
		expect(mentionsPerson("Anything", [null, "", undefined])).toBe(false);
	});

	test("only offers releases that haven't shipped", () => {
		expect(isOpenRelease({ status: "planned" })).toBe(true);
		expect(isOpenRelease({ status: "in-progress" })).toBe(true);
		expect(isOpenRelease({ status: "released" })).toBe(false);
		expect(isOpenRelease({ status: "archived" })).toBe(false);
	});

	test("doesn't ask for contributors once a task is picked up", () => {
		for (const name of ["Help wanted", "help-wanted", "Good first issue", "Open to contributions"]) {
			expect(canSuggestLabel(name, true)).toBe(false);
			expect(canSuggestLabel(name, false)).toBe(true);
		}
		expect(canSuggestLabel("Backend", true)).toBe(true);
	});

	test("only suggests blocking between open tasks", () => {
		expect(isRelationPossible("blocking", "todo", "backlog")).toBe(true);
		expect(isRelationPossible("blocking", "done", "backlog")).toBe(false);
		expect(isRelationPossible("blocking", "todo", "done")).toBe(false);
		expect(isRelationPossible("related", "done", "done")).toBe(true);
	});

	test("needs more than one shared word to match titles", () => {
		const source = tokenize("Releases on public page");
		expect(scoreOverlap(source, "Add public URL to releases admin page")).toBeGreaterThan(0);
		expect(scoreOverlap(source, "User settings page")).toBe(0);
		expect(scoreOverlap(source, "Public page for a completely different and much longer unrelated topic")).toBe(0);
	});

	test("ignores labels used on only one similar task", () => {
		const neighbors = [["backend", "help"], ["backend"], ["backend"], []];
		const labels = [
			{ id: "backend", name: "Backend" },
			{ id: "help", name: "Help wanted" },
		];
		const evidence = buildFrequencyEvidence(neighbors, (ids) => ids, labels);
		expect(evidence).toContain('"Backend" appears on 3/4');
		expect(evidence).not.toContain("Help wanted");
		expect(buildFrequencyEvidence([], () => [], labels)).toBeNull();
	});
});

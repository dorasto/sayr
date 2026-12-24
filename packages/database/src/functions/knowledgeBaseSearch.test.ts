import { describe, expect, test } from "bun:test";
import { KB_SEARCH_MAX_WORDS, kbContainsPattern, normalizeKbSearchText, toKbTsQuery } from "./knowledgeBaseSearch";

describe("toKbTsQuery", () => {
	test("matches every word as a prefix", () => {
		expect(toKbTsQuery("pass res")).toBe("pass:* & res:*");
	});

	test("drops tsquery operators and punctuation", () => {
		expect(toKbTsQuery("a & b | !c (d) 'e':*")).toBe("a:* & b:* & c:* & d:* & e:*");
	});

	test("lower-cases and removes repeated words", () => {
		expect(toKbTsQuery("Reset reset RESET")).toBe("reset:*");
	});

	test("keeps letters outside ASCII", () => {
		expect(toKbTsQuery("café über")).toBe("café:* & über:*");
	});

	test("caps the number of words", () => {
		const many = Array.from({ length: 20 }, (_, i) => `w${i}`).join(" ");
		expect(toKbTsQuery(many)?.split(" & ")).toHaveLength(KB_SEARCH_MAX_WORDS);
	});

	test("is null when there are no words", () => {
		expect(toKbTsQuery("")).toBeNull();
		expect(toKbTsQuery("  &|!  ")).toBeNull();
	});
});

describe("normalizeKbSearchText", () => {
	test("trims and collapses whitespace", () => {
		expect(normalizeKbSearchText("  reset \n  password ")).toBe("reset password");
	});
});

describe("kbContainsPattern", () => {
	test("wraps the text and escapes LIKE wildcards", () => {
		expect(kbContainsPattern("how")).toBe("%how%");
		expect(kbContainsPattern("100%_done\\")).toBe("%100\\%\\_done\\\\%");
	});
});

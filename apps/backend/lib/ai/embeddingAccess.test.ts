import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { canEmbedTasks } from "@repo/database";
import { _resetEditionCache } from "@repo/edition";
import type { OrgAiSettings } from "@repo/util";

const originalEdition = process.env.SAYR_EDITION;

function setEdition(edition: string | undefined) {
	if (edition === undefined) delete process.env.SAYR_EDITION;
	else process.env.SAYR_EDITION = edition;
	_resetEditionCache();
}

type Org = Parameters<typeof canEmbedTasks>[0];

function org(plan: string, ai: Partial<OrgAiSettings> = {}): Org {
	return { plan, settings: { ai } as Org["settings"] };
}

describe("canEmbedTasks", () => {
	beforeEach(() => setEdition("cloud"));
	afterAll(() => setEdition(originalEdition));

	test("follows the plan on cloud", () => {
		expect(canEmbedTasks(org("free"))).toBe(false);
		expect(canEmbedTasks(org("pro"))).toBe(true);
	});

	test("stops when AI is off or rate limited", () => {
		expect(canEmbedTasks(org("pro", { disabled: true }))).toBe(false);
		const until = new Date(Date.now() + 60_000).toISOString();
		expect(canEmbedTasks(org("pro", { rateLimited: { until } }))).toBe(false);
	});

	test("stops when recommendations are off", () => {
		expect(canEmbedTasks(org("pro", { featureToggles: { recommendations: false } }))).toBe(false);
	});

	test("stops only when every recommendation that uses embeddings is off", () => {
		const off = { "recommend-relations": false, "recommend-labels": false, "recommend-category": false };
		expect(canEmbedTasks(org("pro", { featureToggles: off }))).toBe(false);
		expect(canEmbedTasks(org("pro", { featureToggles: { ...off, "recommend-labels": true } }))).toBe(true);
	});
});

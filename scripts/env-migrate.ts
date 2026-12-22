#!/usr/bin/env bun
/**
 * One-off: fill the new 1Password items (sayr-shared-gen / sayr-dev-gen / sayr-prod-gen) from the env we
 * already have, so `pnpm env:gen` can take over. Delete this script once the migration is done.
 *
 * Sources (KEY=value dotenv lines; quotes stripped, double-quoted multi-line values supported; the first file
 * listed wins when two disagree):
 *   prod  .env.zerops                         the current Zerops project env, pasted from Zerops' bulk edit
 *   dev   .env.local + integrations/.env      what local dev runs on today
 *
 * Each key goes to exactly one place:
 *   in dev and prod with the same value  → sayr-shared-gen
 *   in dev and prod with different values → sayr-dev-gen and sayr-prod-gen
 *   only in one                           → that environment's item
 *
 * Prints key NAMES only, never values. Dry run unless --apply. Values reach 1Password by passing the item JSON
 * to `op item edit --template` from a private temp file that is deleted straight after (no values in argv), then
 * reads each item back to check every value saved.
 *
 * Usage (normal terminal, 1Password unlocked with CLI integration):
 *   bun scripts/env-migrate.ts                    show the plan
 *   bun scripts/env-migrate.ts --skip A,B         leave keys out (e.g. ones nothing reads any more)
 *   bun scripts/env-migrate.ts --apply            write it
 *   --force   overwrite a field that already exists in 1Password with a different value
 *   --shared A,B   these belong in shared even though dev differs: local is stale, the prod value is used
 */

import { randomBytes } from "node:crypto";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const VAULT = "Sayr";
const ITEMS = { shared: "sayr-shared-gen", dev: "sayr-dev-gen", prod: "sayr-prod-gen" } as const;
const PROD_SOURCES = [".env.zerops"];
const DEV_SOURCES = [".env.local", "integrations/.env"];
/** Junk picked up by the old gen.sh from 1Password's built-in fields. */
const ALWAYS_SKIP = ["password", "notesPlain"];
const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

type Scope = keyof typeof ITEMS;
type OpField = { id?: string; label?: string; purpose?: string; type?: string; value?: string; section?: unknown };
type OpItem = { fields?: OpField[] } & Record<string, unknown>;

const argv = process.argv.slice(2);
const apply = argv.includes("--apply");
const force = argv.includes("--force");
const listArg = (flag: string) => {
	const i = argv.indexOf(flag);
	return i > -1 ? (argv[i + 1] ?? "").split(",").filter(Boolean) : [];
};
const skip = new Set([...ALWAYS_SKIP, ...listArg("--skip")]);
const forceShared = new Set(listArg("--shared"));

/* ------------------------------------------------------------- parse ---- */

function parseDotenv(text: string, file: string): Map<string, string> {
	const out = new Map<string, string>();
	const lines = text.split(/\r?\n/);
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]!.trim();
		if (!line || line.startsWith("#")) continue;
		const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
		if (!m) throw new Error(`${file} line ${i + 1} isn't KEY=value`);
		let value = m[2]!;
		const quote = value[0];
		if ((quote === '"' || quote === "'") && !(value.length >= 2 && value.endsWith(quote))) {
			// Multi-line quoted value: read until the closing quote.
			const parts = [value.slice(1)];
			while (++i < lines.length) {
				const next = lines[i]!;
				if (next.endsWith(quote)) {
					parts.push(next.slice(0, -1));
					break;
				}
				parts.push(next);
			}
			value = parts.join("\n");
		} else if ((quote === '"' || quote === "'") && value.length >= 2) {
			value = value.slice(1, -1);
		}
		out.set(m[1]!, value);
	}
	return out;
}

/** Merges sources in order. The first file wins a conflict (root .env.local is the source of truth for dev). */
async function readSources(files: string[], label: string): Promise<Map<string, string>> {
	const merged = new Map<string, string>();
	const ignored: string[] = [];
	for (const rel of files) {
		const file = Bun.file(resolve(ROOT, rel));
		if (!(await file.exists())) throw new Error(`${rel} not found (${label} source)`);
		for (const [k, v] of parseDotenv(await file.text(), rel)) {
			if (!merged.has(k)) merged.set(k, v);
			else if (merged.get(k) !== v) ignored.push(`${k} (${rel})`);
		}
	}
	if (ignored.length) {
		console.log(`ℹ️  ${label}: ${files[0]} wins over a different value for: ${ignored.join(", ")}`);
	}
	return merged;
}

/* ---------------------------------------------------------------- op ---- */

async function run(cmd: string[], stdin?: string): Promise<string> {
	const proc = Bun.spawn(cmd, { stdin: stdin === undefined ? "ignore" : "pipe", stdout: "pipe", stderr: "pipe" });
	if (stdin !== undefined && proc.stdin) {
		proc.stdin.write(stdin);
		proc.stdin.end();
	}
	const [out, err, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (code !== 0) {
		const hint = err.includes("connecting to desktop app")
			? "\n   → Is 1Password unlocked with CLI integration on? Running inside Paseo? Use a normal terminal."
			: "";
		throw new Error(`${cmd.slice(0, 3).join(" ")} failed (exit ${code}): ${err.trim()}${hint}`);
	}
	return out;
}

const getItem = async (title: string) =>
	JSON.parse(await run(["op", "item", "get", title, "--vault", VAULT, "--format", "json"])) as OpItem;

/**
 * Saves an edited item via `--template` (1Password's documented way to pass sensitive values). The template lives
 * in a private temp dir for the duration of the call and is deleted afterwards.
 */
async function editItem(title: string, item: OpItem) {
	const dir = await mkdtemp(join(tmpdir(), "sayr-env-migrate-"));
	await chmod(dir, 0o700);
	const path = join(dir, "item.json");
	try {
		await writeFile(path, JSON.stringify(item), { mode: 0o600 });
		await run(["op", "item", "edit", title, "--vault", VAULT, "--template", path]);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

/** Custom (env var) fields of an item: label → value. */
const customFields = (item: OpItem) =>
	new Map((item.fields ?? []).filter((f) => f.label && !f.purpose).map((f) => [f.label!, f.value ?? ""]));

/* -------------------------------------------------------------- plan ---- */

async function main() {
	const prod = await readSources(PROD_SOURCES, "prod");
	const dev = await readSources(DEV_SOURCES, "dev");

	const invalid = [...new Set([...prod.keys(), ...dev.keys()])].filter((k) => !KEY_PATTERN.test(k));
	if (invalid.length) throw new Error(`Not valid env var names: ${invalid.join(", ")}`);

	const plan: Record<Scope, Map<string, string>> = { shared: new Map(), dev: new Map(), prod: new Map() };
	for (const key of [...new Set([...prod.keys(), ...dev.keys()])].sort()) {
		if (skip.has(key)) continue;
		const p = prod.get(key);
		const d = dev.get(key);
		if (forceShared.has(key) && p === undefined) throw new Error(`--shared ${key}: not in .env.zerops`);
		if (p !== undefined && (p === d || forceShared.has(key))) plan.shared.set(key, p);
		else {
			if (d !== undefined) plan.dev.set(key, d);
			if (p !== undefined) plan.prod.set(key, p);
		}
	}

	const existing = Object.fromEntries(
		await Promise.all((Object.keys(ITEMS) as Scope[]).map(async (s) => [s, await getItem(ITEMS[s])] as const))
	) as Record<Scope, OpItem>;

	// A key must end up in shared XOR an environment item — including fields already in 1Password.
	const currentFields = Object.fromEntries((Object.keys(ITEMS) as Scope[]).map((s) => [s, customFields(existing[s])])) as Record<
		Scope,
		Map<string, string>
	>;
	const clashes = [
		...[...plan.shared.keys()].filter((k) => currentFields.dev.has(k) || currentFields.prod.has(k)),
		...[...plan.dev.keys(), ...plan.prod.keys()].filter((k) => currentFields.shared.has(k)),
	];

	console.log(`${apply ? "Applying" : "Plan (dry run — add --apply to write)"}:`);
	let conflicts = 0;
	const edits: Record<Scope, { add: string[]; update: string[] }> = {
		shared: { add: [], update: [] },
		dev: { add: [], update: [] },
		prod: { add: [], update: [] },
	};
	for (const scope of Object.keys(ITEMS) as Scope[]) {
		const current = currentFields[scope];
		const unchanged: string[] = [];
		const changed: string[] = [];
		for (const [k, v] of plan[scope]) {
			if (!current.has(k)) edits[scope].add.push(k);
			else if (current.get(k) === v) unchanged.push(k);
			else changed.push(k);
		}
		if (force) edits[scope].update.push(...changed);
		else conflicts += changed.length;

		console.log(`\n${ITEMS[scope]} (${plan[scope].size} keys)`);
		if (edits[scope].add.length) console.log(`   + add:       ${edits[scope].add.join(", ")}`);
		if (changed.length) console.log(`   ${force ? "~ overwrite" : "! differs  "}: ${changed.join(", ")}`);
		if (unchanged.length) console.log(`   = same:      ${unchanged.join(", ")}`);
		const extra = [...current.keys()].filter((k) => !plan[scope].has(k));
		if (extra.length) console.log(`   (already in 1Password, not in sources — left alone: ${extra.join(", ")})`);
	}
	const skipped = [...skip].filter((k) => prod.has(k) || dev.has(k));
	if (skipped.length) console.log(`\nSkipped: ${skipped.join(", ")}`);

	if (clashes.length) {
		console.error(`\n❌ Would put these in both ${ITEMS.shared} and an environment item: ${clashes.join(", ")}`);
		console.error("   Remove the existing field in 1Password first, or --skip the key.");
		process.exit(1);
	}
	if (conflicts) {
		console.error(`\n❌ ${conflicts} field(s) already exist in 1Password with a different value (marked "!"). Re-run with --force to overwrite.`);
		process.exit(1);
	}
	if (!apply) process.exit(0);

	/* ------------------------------------------------------------- apply ---- */

	for (const scope of Object.keys(ITEMS) as Scope[]) {
		const { add, update } = edits[scope];
		if (!add.length && !update.length) continue;
		const item = existing[scope];
		const fields = item.fields ?? [];
		for (const key of update) {
			const field = fields.find((f) => f.label === key && !f.purpose);
			if (field) field.value = plan[scope].get(key)!;
		}
		for (const key of add) {
			fields.push({ id: randomBytes(13).toString("hex"), type: "CONCEALED", label: key, value: plan[scope].get(key)! });
		}
		item.fields = fields;
		await editItem(ITEMS[scope], item);

		// `op item edit` can exit 0 without saving fields, so read the item back and check every value.
		const saved = customFields(await getItem(ITEMS[scope]));
		const missing = [...add, ...update].filter((k) => saved.get(k) !== plan[scope].get(k));
		if (missing.length) {
			throw new Error(
				`${ITEMS[scope]}: op reported success but ${missing.length} field(s) didn't save: ${missing.join(", ")}`
			);
		}
		console.log(`✅ ${ITEMS[scope]}: ${add.length} added, ${update.length} overwritten (verified)`);
	}
	console.log("\nNext: `pnpm env:gen` (dev), then `pnpm env:gen:prod` — it should report no changes against .env.zerops.");
}

try {
	await main();
} catch (e) {
	console.error(`❌ ${e instanceof Error ? e.message : String(e)}`);
	process.exit(1);
}

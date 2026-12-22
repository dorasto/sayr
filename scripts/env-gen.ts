#!/usr/bin/env bun
/**
 * Generate local env files from 1Password.
 *
 * Values come from two items in the Sayr vault:
 *   sayr-shared-gen   keys identical in every environment
 *   sayr-<env>-gen    keys specific to that environment
 * A key must live in exactly one of the two (the script fails otherwise).
 *
 * Usage (needs the 1Password desktop app + CLI integration; run it from a
 * normal terminal — `op` can't reach the app from inside Paseo):
 *   pnpm env:gen        (bun scripts/env-gen.ts dev)  → local .env.local files
 *   pnpm env:gen:prod   (bun scripts/env-gen.ts prod) → .env.zerops, for pasting into Zerops
 *
 * What `prod` does: shared + prod values (never .env.override) → .env.zerops
 * as bare KEY="value" lines, validated for Zerops (no line breaks / quotes).
 * If a previous .env.zerops exists, prints added/changed/removed key names
 * since then, or "nothing to paste" if identical. Also updates env-keys.json.
 *
 * What `dev` does:
 *   1. Builds .env.gen.dev at the repo root: op:// references only, no values.
 *   2. Resolves it with a single `op inject`.
 *   3. If .env.override exists at the repo root, its KEY=value lines replace
 *      matching keys (or are appended if new). Local only — never prod.
 *   4. Writes the result to every target in TARGETS (.env.local in each
 *      app/package that reads env).
 *   5. Writes env-keys.json: key names only (no values), recording whether
 *      each key is shared / dev / prod. Safe to commit; read by `pnpm env:check`.
 *
 * Cross-platform (Linux, macOS, Windows) — only needs bun + op.
 * Ported from doras-mono's scripts/env-gen.ts; keep the two in step.
 * Leaves gen.sh / gen.ps1 / the older package.json env scripts untouched.
 */

import { chmod, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const VAULT = "Sayr";
const ENVIRONMENTS = ["dev", "prod"] as const;
const SHARED_ITEM = "sayr-shared-gen";
const KEYS_FILE = "env-keys.json";
/** Optional per-developer local overrides at the repo root (gitignored by `.env.*`). */
const OVERRIDE_FILE = ".env.override";
/** Prod output for a manual paste into Zerops. Gitignored by `.env.*`; kept as the baseline for the next diff. */
const ZEROPS_FILE = ".env.zerops";

/** Where resolved env files are written, relative to the repo root. */
const TARGETS = [
	"apps/backend/.env.local",
	"apps/landing/.env.local",
	"apps/marketing/.env.local",
	"apps/start/.env.local",
	"apps/worker/.env.local",
	"integrations/.env.local",
	"packages/database/.env.local",
] as const;

const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

type Environment = (typeof ENVIRONMENTS)[number];
type OpField = { label?: string; purpose?: string; type?: string };
type OpItem = { fields?: OpField[] };
/** Which item a key lives in. */
export type KeyScope = "shared" | Environment;
export type EnvKeysFile = {
	$comment: string;
	vault: string;
	items: Record<KeyScope, string>;
	/** Key name → the item(s) it lives in. "shared" or a list of environments. */
	keys: Record<string, "shared" | Environment[]>;
};

const itemFor = (env: Environment) => `sayr-${env}-gen`;

/* ---------------------------------------------------------------- op ---- */

async function run(cmd: string[]): Promise<string> {
	const proc = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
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

/** Env-var field labels of an item (built-in fields like notesPlain/password skipped). */
async function itemKeys(title: string): Promise<string[]> {
	const item = JSON.parse(await run(["op", "item", "get", title, "--vault", VAULT, "--format", "json"])) as OpItem;
	const keys: string[] = [];
	for (const f of item.fields ?? []) {
		// Built-in category fields carry a `purpose` (NOTES, PASSWORD, USERNAME).
		if (!f.label || f.purpose) continue;
		if (!KEY_PATTERN.test(f.label)) {
			throw new Error(`${title}: field "${f.label}" isn't a valid env var name — rename it in 1Password`);
		}
		keys.push(f.label);
	}
	return keys.sort();
}

/* ------------------------------------------------------------- build ---- */

type Layout = { shared: string[]; perEnv: Record<Environment, string[]> };

async function readLayout(): Promise<Layout> {
	const [shared, ...envKeys] = await Promise.all([itemKeys(SHARED_ITEM), ...ENVIRONMENTS.map((e) => itemKeys(itemFor(e)))]);
	const perEnv = Object.fromEntries(ENVIRONMENTS.map((e, i) => [e, envKeys[i]!])) as Record<Environment, string[]>;

	// Never overwrite working env files with nothing (e.g. items that exist but were never filled).
	if (!shared.length && ENVIRONMENTS.every((e) => !perEnv[e].length)) {
		throw new Error(`${[SHARED_ITEM, ...ENVIRONMENTS.map(itemFor)].join(", ")} are all empty — nothing written.`);
	}

	const sharedSet = new Set(shared);
	const clashes = ENVIRONMENTS.flatMap((e) => perEnv[e].filter((k) => sharedSet.has(k)).map((k) => `${k} (${itemFor(e)})`));
	if (clashes.length) {
		throw new Error(
			`These keys are in both ${SHARED_ITEM} and an environment item — keep each in exactly one:\n   ${clashes.join("\n   ")}`,
		);
	}
	return { shared, perEnv };
}

/** dotenv template of op:// references for one environment. `op inject` swaps in the values. */
function buildTemplate(layout: Layout, env: Environment, { header = true }: { header?: boolean } = {}): string {
	const lines = [
		...(header
			? [
				  `# Generated by scripts/env-gen.ts (${env}) from 1Password. Don't edit — this file is overwritten on every run.`,
				  `# For local changes, put KEY=value lines in ${OVERRIDE_FILE} at the repo root.`,
			  ]
			: []),
		...layout.shared.map((k) => `${k}="op://${VAULT}/${SHARED_ITEM}/${k}"`),
		...layout.perEnv[env].map((k) => `${k}="op://${VAULT}/${itemFor(env)}/${k}"`),
	];
	return lines.join("\n") + "\n";
}

function buildKeysFile(layout: Layout): EnvKeysFile {
	const keys: EnvKeysFile["keys"] = {};
	for (const k of layout.shared) keys[k] = "shared";
	for (const env of ENVIRONMENTS) {
		for (const k of layout.perEnv[env]) {
			const current = keys[k];
			keys[k] = Array.isArray(current) ? [...current, env] : [env];
		}
	}
	const sorted = Object.fromEntries(Object.entries(keys).sort(([a], [b]) => a.localeCompare(b)));
	return {
		$comment: "Generated by scripts/env-gen.ts. Env var NAMES only (no values) and which 1Password item each lives in.",
		vault: VAULT,
		items: { shared: SHARED_ITEM, ...Object.fromEntries(ENVIRONMENTS.map((e) => [e, itemFor(e)])) } as Record<KeyScope, string>,
		keys: sorted,
	};
}

/* --------------------------------------------------------- overrides ---- */

type OverrideResult = { text: string; replaced: string[]; added: string[] };

/**
 * Parse .env.override: `KEY=value` lines (optional `export ` prefix), comments
 * and blank lines ignored. Values are kept exactly as written (quotes and all).
 */
function parseOverrides(text: string): Map<string, string> {
	const overrides = new Map<string, string>();
	for (const [i, raw] of text.split(/\r?\n/).entries()) {
		const line = raw.trim();
		if (!line || line.startsWith("#")) continue;
		const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
		if (!m) throw new Error(`${OVERRIDE_FILE} line ${i + 1} isn't KEY=value`);
		if (overrides.has(m[1]!)) console.log(`⚠️  ${OVERRIDE_FILE}: ${m[1]} is set more than once — the last one wins`);
		overrides.set(m[1]!, m[2]!);
	}
	return overrides;
}

/** Replace overridden keys in place; append override-only keys at the end. */
function applyOverrides(resolved: string, overrides: Map<string, string>): OverrideResult {
	const replaced: string[] = [];
	const out: string[] = [];
	for (const line of resolved.replace(/\n$/, "").split("\n")) {
		const key = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=/)?.[1];
		if (key && overrides.has(key)) {
			out.push(`# overridden by ${OVERRIDE_FILE}`, `${key}=${overrides.get(key)}`);
			replaced.push(key);
		} else {
			out.push(line);
		}
	}
	const added = [...overrides.keys()].filter((k) => !replaced.includes(k));
	if (added.length) {
		out.push("", `# added by ${OVERRIDE_FILE}`, ...added.map((k) => `${k}=${overrides.get(k)}`));
	}
	return { text: out.join("\n") + "\n", replaced, added };
}

/* --------------------------------------------------------------- cli ---- */

async function generateLocal(env: Environment) {
	const layout = await readLayout();
	const templatePath = join(ROOT, `.env.gen.${env}`);
	await writeFile(templatePath, buildTemplate(layout, env));

	// One inject for all targets — resolved values go straight to files, never to the terminal.
	let resolved = await run(["op", "inject", "-i", templatePath]);

	// Per-developer local overrides (never used for prod output).
	const overrideFile = Bun.file(join(ROOT, OVERRIDE_FILE));
	let overrideResult: OverrideResult | undefined;
	if (await overrideFile.exists()) {
		overrideResult = applyOverrides(resolved, parseOverrides(await overrideFile.text()));
		resolved = overrideResult.text;
	}

	const written: string[] = [];
	const skipped: string[] = [];
	for (const target of TARGETS) {
		const dir = join(ROOT, dirname(target));
		if (!existsSync(dir)) {
			skipped.push(target);
			continue;
		}
		const path = join(ROOT, target);
		await writeFile(path, resolved, { mode: 0o600 });
		await chmod(path, 0o600).catch(() => {}); // no-op on Windows
		written.push(target);
	}

	await writeFile(join(ROOT, KEYS_FILE), JSON.stringify(buildKeysFile(layout), null, 4) + "\n");

	const total = layout.shared.length + layout.perEnv[env].length;
	console.log(`✅ ${env}: ${total} keys (${layout.shared.length} shared + ${layout.perEnv[env].length} ${env}) → ${written.length} files`);
	for (const t of written) console.log(`   ${t}`);
	if (skipped.length) console.log(`⚠️  Skipped (folder missing): ${skipped.join(", ")}`);

	const others = ENVIRONMENTS.filter((e) => e !== env);
	for (const other of others) {
		const mine = new Set(layout.perEnv[env]);
		const only = layout.perEnv[other].filter((k) => !mine.has(k));
		if (only.length) console.log(`ℹ️  ${only.length} keys exist only in ${other} (not in your ${env} env): ${only.join(", ")}`);
	}
	if (overrideResult) {
		const { replaced, added } = overrideResult;
		console.log(`🔧 ${OVERRIDE_FILE}: ${replaced.length} overridden, ${added.length} added`);
		if (replaced.length) console.log(`   overridden: ${replaced.join(", ")}`);
		if (added.length) console.log(`   added:      ${added.join(", ")}`);
		const known = new Set([...layout.shared, ...ENVIRONMENTS.flatMap((e) => layout.perEnv[e])]);
		const unknown = added.filter((k) => !known.has(k));
		if (unknown.length) console.log(`⚠️  Not in any 1Password item — typo? ${unknown.join(", ")}`);
	}
	console.log(`   Key list → ${KEYS_FILE}`);
}

/* ------------------------------------------------------------ zerops ---- */

/** `KEY="value"` — Zerops values can't contain line breaks, and `"` would break the quoting. */
const ZEROPS_LINE = /^([A-Za-z_][A-Za-z0-9_]*)="([^"\r\n]*)"$/;

/** Parse a previously generated .env.zerops (KEY="value" or KEY=value lines). */
function parseZeropsFile(text: string): Map<string, string> {
	const out = new Map<string, string>();
	for (const line of text.split(/\r?\n/)) {
		const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
		if (!m) continue;
		const value = m[2]!;
		out.set(m[1]!, value.length >= 2 && value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value);
	}
	return out;
}

/**
 * Prod env for a manual paste into Zerops (Project → Environment variables →
 * Secret, bulk edit). Pure 1Password — .env.override is never applied.
 * If a previous .env.zerops exists, reports what changed since then (names only).
 */
async function generateZerops() {
	const env: Environment = "prod";
	const layout = await readLayout();
	const templatePath = join(ROOT, `.env.gen.${env}`);
	// No header: everything in the output is meant to be pasted.
	await writeFile(templatePath, buildTemplate(layout, env, { header: false }));
	const resolved = await run(["op", "inject", "-i", templatePath]);

	// Validate before writing anything, so a bad value can't produce a broken paste.
	const next = new Map<string, string>();
	let lastKey = "";
	for (const line of resolved.replace(/\n$/, "").split("\n")) {
		const m = line.match(ZEROPS_LINE);
		if (!m) {
			// A KEY= line that fails the strict match has a `"` in its value;
			// anything else is the continuation of a multi-line value.
			const ownKey = line.match(/^([A-Za-z_][A-Za-z0-9_]*)="/)?.[1];
			const problem = ownKey
				? `${ownKey}'s value contains a double quote (or a line break)`
				: `${lastKey || "the first key"}'s value contains a line break`;
			throw new Error(`${problem} — Zerops can't take that. Fix it in 1Password. Nothing was written.`);
		}
		next.set(m[1]!, m[2]!);
		lastKey = m[1]!;
	}
	const expected = layout.shared.length + layout.perEnv[env].length;
	if (next.size !== expected) throw new Error(`Expected ${expected} keys, got ${next.size}`);

	const outPath = join(ROOT, ZEROPS_FILE);
	const previousFile = Bun.file(outPath);
	const previous = (await previousFile.exists()) ? parseZeropsFile(await previousFile.text()) : undefined;

	await writeFile(outPath, resolved, { mode: 0o600 });
	await chmod(outPath, 0o600).catch(() => {}); // no-op on Windows
	await writeFile(join(ROOT, KEYS_FILE), JSON.stringify(buildKeysFile(layout), null, 4) + "\n");

	console.log(`✅ ${env}: ${next.size} keys (${layout.shared.length} shared + ${layout.perEnv[env].length} ${env}) → ${ZEROPS_FILE}`);

	if (!previous) {
		console.log(`ℹ️  No previous ${ZEROPS_FILE} to compare against — paste the whole file.`);
	} else {
		const added = [...next.keys()].filter((k) => !previous.has(k));
		const removed = [...previous.keys()].filter((k) => !next.has(k));
		const changed = [...next.keys()].filter((k) => previous.has(k) && previous.get(k) !== next.get(k));
		if (!added.length && !removed.length && !changed.length) {
			console.log(`✅ No changes since the previous ${ZEROPS_FILE} — nothing to paste.`);
			console.log(`   (Assumes that one was pasted and nobody edited Zerops directly since.)`);
			return;
		}
		console.log(`🔄 Changes since the previous ${ZEROPS_FILE}:`);
		if (added.length) console.log(`   + added (${added.length}):   ${added.join(", ")}`);
		if (changed.length) console.log(`   ~ changed (${changed.length}): ${changed.join(", ")}`);
		if (removed.length) {
			console.log(`   - removed (${removed.length}): ${removed.join(", ")}`);
			console.log(`   ⚠️  Pasting deletes the removed keys from Zerops — redeploy any service that still reads them.`);
		}
		const viteChanged = [...added, ...changed, ...removed].filter((k) => k.startsWith("VITE_"));
		if (viteChanged.length) console.log(`   ⚠️  VITE_* keys changed — start/landing/marketing need a rebuild, not just a restart.`);
	}
	console.log(`   → Paste all of ${ZEROPS_FILE} into Zerops → Project → Environment variables → Secret (bulk edit).`);
	console.log(`   Keep the file (gitignored) — it's the baseline for the next comparison.`);
}

/* -------------------------------------------------------------- main ---- */

const arg = process.argv[2];
if (arg !== "dev" && arg !== "prod") {
	console.error(`Usage: pnpm env:gen | pnpm env:gen:prod  (bun scripts/env-gen.ts <dev|prod>)\n   dev   → local .env.local files\n   prod  → ${ZEROPS_FILE} for pasting into Zerops`);
	process.exit(1);
}
try {
	if (arg === "prod") await generateZerops();
	else await generateLocal(arg);
} catch (e) {
	console.error(`❌ ${e instanceof Error ? e.message : String(e)}`);
	process.exit(1);
}

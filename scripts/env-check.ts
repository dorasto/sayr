#!/usr/bin/env bun
/**
 * Env drift check — compares env var NAMES (never values) across:
 *
 *   code         process.env.X / import.meta.env.X / Bun.env.X
 *   1Password    env-keys.json (written by scripts/env-gen.ts)
 *   zerops.yml   service-level envVariables (PORT, HOST, …)
 *   Zerops       project env var names via the Zerops API (optional)
 *
 * Keys read in code but not in 1Password are split into:
 *   - no default   → real gaps: the code needs a value and nothing provides one
 *   - has default  → `?? "x"` / `|| "x"` / `=== "x"` right after the read; the
 *                    default is shown (it's committed code, so not a secret)
 *   - noted        → explained in env-check.notes.json (unused code, optional, …)
 * Keys first referenced in this PR's diff are called out separately.
 *
 * Never fails the build — it warns. Writes markdown to --out (default: stdout).
 * Read-only: runs `git ls-files` / `git diff`, and GETs from the Zerops API.
 *
 * Usage:
 *   bun scripts/env-check.ts [--base origin/main] [--out report.md]
 * Zerops comparison runs when ZEROPS_TOKEN is set, plus ZEROPS_PROJECT_ID or
 * ZEROPS_SERVICE_ID (any service in the project; its projectId is looked up).
 * ZEROPS_API (default https://api.app-prg1.zerops.io) selects the region.
 *
 * Ported from doras-mono's scripts/env-check.ts; keep the two in step.
 */

const ROOT = new URL("..", import.meta.url).pathname;
const KEYS_FILE = "env-keys.json";
const NOTES_FILE = "env-check.notes.json";
const SCAN_DIRS = ["apps", "packages", "integrations"];
/** Code that never runs in dev/prod with this env: the published SDK/CLI/plugin read their users' env, not ours. */
const EXCLUDE_PREFIXES = ["packages/public/", "packages/cli/", "packages/paseo-plugin/"];
const SCAN_EXTENSIONS = /\.(ts|tsx|js|jsx|mjs|cjs|astro)$/;
/** Set by the runtime/tooling, never by us. */
const BUILTIN_KEYS = new Set(["NODE_ENV", "DEV", "PROD", "MODE", "SSR", "BASE_URL"]);
/** Marker so the workflow can find and update its own PR comment. */
const REPORT_MARKER = "<!-- env-check -->";
const MAX_DEFAULT_LENGTH = 60;

const ENV_PATTERNS = [
	/\b(?:process\.env|import\.meta\.env|Bun\.env)\.([A-Z_][A-Z0-9_]*)/g,
	/\b(?:process\.env|import\.meta\.env|Bun\.env)\[\s*["'`]([A-Z_][A-Z0-9_]*)["'`]\s*\]/g,
];
/** A literal right after `??` / `||` (strings may contain commas, so match them whole). */
const FALLBACK_LITERAL = /^\s*(?:\?\?|\|\|)\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`$]*`|-?\d+(?:\.\d+)?|true|false|null)/;
/** Any other expression after `??` / `||`, up to the end of the argument/statement. */
const FALLBACK_EXPRESSION = /^\s*(?:\?\?|\|\|)\s*([^,;)}\n]+?)\s*(?:[,;)}]|\/\/|$)/;
/** `=== "x"` / `!== "x"`: unset simply means "not x". */
const COMPARISON = /^\s*([!=]==?)\s*("[^"]*"|'[^']*')/;

/** One place a key is read, plus the default the code applies there (if any). */
type Site = { file: string; line: number; fallback?: string };
type EnvKeysFile = { keys: Record<string, "shared" | string[]> };
type NotesFile = { notes: Record<string, string> };

/* ------------------------------------------------------------ helpers ---- */

function args() {
	const get = (flag: string) => {
		const i = process.argv.indexOf(flag);
		return i > -1 ? process.argv[i + 1] : undefined;
	};
	return { base: get("--base"), out: get("--out") };
}

async function sh(cmd: string[]): Promise<string> {
	const proc = Bun.spawn(cmd, { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
	const [out, err, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (code !== 0) throw new Error(`${cmd.join(" ")} failed: ${err.trim()}`);
	return out;
}

/** The default the code applies right after an env read, as source text. */
function fallbackAfter(rest: string): string | undefined {
	const literal = rest.match(FALLBACK_LITERAL);
	if (literal) return literal[1];
	const cmp = rest.match(COMPARISON);
	if (cmp) return `${cmp[1]} ${cmp[2]} (unset → ${cmp[1].startsWith("=") ? "false" : "true"})`;
	const expr = rest.match(FALLBACK_EXPRESSION);
	return expr?.[1];
}

/** Env reads on one line of source. */
function readsIn(text: string): { key: string; fallback?: string }[] {
	const found: { key: string; fallback?: string }[] = [];
	for (const re of ENV_PATTERNS) {
		for (const m of text.matchAll(re)) {
			found.push({ key: m[1]!, fallback: fallbackAfter(text.slice(m.index! + m[0].length)) });
		}
	}
	return found;
}

const code = (s: string) => `\`${s.replaceAll("`", "'")}\``;
const list = (keys: string[]) => keys.map(code).join(", ");
const truncate = (s: string) => (s.length > MAX_DEFAULT_LENGTH ? s.slice(0, MAX_DEFAULT_LENGTH - 1) + "…" : s);
const where = (s: Site) => code(`${s.file}:${s.line}`);

/* ------------------------------------------------------------ sources ---- */

/** Every env key read in tracked source files → every place it's read. */
async function scanCode(): Promise<Map<string, Site[]>> {
	const files = (await sh(["git", "ls-files", "--", ...SCAN_DIRS]))
		.split("\n")
		.filter((f) => SCAN_EXTENSIONS.test(f) && !EXCLUDE_PREFIXES.some((p) => f.startsWith(p)));
	const found = new Map<string, Site[]>();
	for (const file of files) {
		const lines = (await Bun.file(ROOT + file).text()).split("\n");
		lines.forEach((text, i) => {
			for (const { key, fallback } of readsIn(text)) {
				const sites = found.get(key) ?? [];
				sites.push({ file, line: i + 1, fallback });
				found.set(key, sites);
			}
		});
	}
	return found;
}

/** Keys referenced on lines added since `base` (this PR's diff). */
async function keysAddedSince(base: string): Promise<Set<string>> {
	const keys = new Set<string>();
	let diff: string;
	try {
		diff = await sh(["git", "diff", "--unified=0", `${base}...HEAD`, "--", ...SCAN_DIRS]);
	} catch {
		console.error(`⚠️  Couldn't diff against ${base} — treating every gap as pre-existing.`);
		return keys;
	}
	let file = "";
	for (const line of diff.split("\n")) {
		if (line.startsWith("+++ ")) file = line.slice(6);
		else if (line.startsWith("+") && !EXCLUDE_PREFIXES.some((p) => file.startsWith(p)) && SCAN_EXTENSIONS.test(file)) {
			for (const { key } of readsIn(line)) keys.add(key);
		}
	}
	return keys;
}

/** Keys set per-service in zerops.yml (build/run envVariables). */
async function zeropsYmlKeys(): Promise<Set<string>> {
	const file = Bun.file(ROOT + "zerops.yml");
	if (!(await file.exists())) return new Set();
	type Setup = { build?: { envVariables?: Record<string, unknown> }; run?: { envVariables?: Record<string, unknown> } };
	const doc = Bun.YAML.parse(await file.text()) as { zerops?: Setup[] };
	const keys = new Set<string>();
	for (const s of doc.zerops ?? []) {
		for (const k of Object.keys(s.build?.envVariables ?? {})) keys.add(k);
		for (const k of Object.keys(s.run?.envVariables ?? {})) keys.add(k);
	}
	return keys;
}

async function readNotes(): Promise<Map<string, string>> {
	const file = Bun.file(ROOT + NOTES_FILE);
	if (!(await file.exists())) return new Map();
	return new Map(Object.entries((JSON.parse(await file.text()) as NotesFile).notes ?? {}));
}

type ZeropsResult = { keys: Set<string> } | { skipped: string };

/** Project-level USER env var names from Zerops. Only `key` is read — never `content`. */
async function zeropsProjectKeys(): Promise<ZeropsResult> {
	const token = process.env.ZEROPS_TOKEN;
	if (!token) return { skipped: "ZEROPS_TOKEN not set" };
	const api = process.env.ZEROPS_API ?? "https://api.app-prg1.zerops.io";
	const get = async (path: string) => {
		const res = await fetch(`${api}/api/rest/public${path}`, { headers: { Authorization: `Bearer ${token}` } });
		if (!res.ok) throw new Error(`GET ${path} → HTTP ${res.status}`);
		return res.json() as Promise<Record<string, unknown>>;
	};
	try {
		let projectId = process.env.ZEROPS_PROJECT_ID;
		if (!projectId) {
			const serviceId = process.env.ZEROPS_SERVICE_ID;
			if (!serviceId) return { skipped: "set ZEROPS_PROJECT_ID or ZEROPS_SERVICE_ID" };
			projectId = String((await get(`/service-stack/${serviceId}`)).projectId ?? "");
			if (!projectId) return { skipped: "couldn't read projectId from the service" };
		}
		const body = (await get(`/project/${projectId}/env`)) as { items?: { key?: string; type?: string }[] };
		return { keys: new Set((body.items ?? []).filter((i) => i.type !== "SYSTEM" && i.key).map((i) => i.key!)) };
	} catch (e) {
		return { skipped: e instanceof Error ? e.message : String(e) };
	}
}

/* -------------------------------------------------------------- main ---- */

const { base, out } = args();
const keysFile = Bun.file(ROOT + KEYS_FILE);
if (!(await keysFile.exists())) {
	console.error(`❌ ${KEYS_FILE} not found — run \`pnpm env:gen\` and commit it.`);
	process.exit(1);
}
const opKeys = (JSON.parse(await keysFile.text()) as EnvKeysFile).keys;
const inOp = new Set(Object.keys(opKeys));
const inProd = new Set(Object.entries(opKeys).filter(([, s]) => s === "shared" || s.includes("prod")).map(([k]) => k));

const [reads, ymlKeys, notes, zerops, added] = await Promise.all([
	scanCode(),
	zeropsYmlKeys(),
	readNotes(),
	zeropsProjectKeys(),
	base ? keysAddedSince(base) : Promise.resolve(new Set<string>()),
]);

const sorted = (s: Iterable<string>) => [...s].sort();
const notInOp = sorted(reads.keys()).filter((k) => !inOp.has(k) && !ymlKeys.has(k) && !BUILTIN_KEYS.has(k));

/** A key "has a default" only if every place that reads it applies one. */
const sitesWithoutDefault = (k: string) => reads.get(k)!.filter((s) => s.fallback === undefined);
const noted = notInOp.filter((k) => notes.has(k));
const withDefault = notInOp.filter((k) => !notes.has(k) && sitesWithoutDefault(k).length === 0);
const gaps = notInOp.filter((k) => !notes.has(k) && sitesWithoutDefault(k).length > 0);

const newGaps = gaps.filter((k) => added.has(k));
const newWithDefault = withDefault.filter((k) => added.has(k));
const oldGaps = gaps.filter((k) => !added.has(k));
const unused = sorted(inOp).filter((k) => !reads.has(k));
const staleNotes = sorted(notes.keys()).filter((k) => !reads.has(k) || inOp.has(k));
const notInZerops = "keys" in zerops ? sorted(inProd).filter((k) => !zerops.keys.has(k)) : [];
const zeropsOnly = "keys" in zerops ? sorted(zerops.keys).filter((k) => !inOp.has(k)) : [];

/** Distinct defaults for a key, e.g. `"8080"` or `"64"` · `"32"` if they differ per site. */
const defaultsOf = (k: string) => [...new Set(reads.get(k)!.map((s) => truncate(s.fallback!)))].map(code).join(" · ");

const actionable = newGaps.length + notInZerops.length + zeropsOnly.length;
const md: string[] = [REPORT_MARKER, "## 🔑 Env check"];

if (!actionable) md.push("", "✅ No env changes needing action.");

if (newGaps.length) {
	md.push(
		"",
		`### ⚠️ New env vars in this PR with no default and not in 1Password (${newGaps.length})`,
		"",
		...newGaps.map((k) => `- \`${k}\` — read in ${where(sitesWithoutDefault(k)[0]!)}`),
		"",
		"Add each to `sayr-shared-gen` (same value everywhere) or to `sayr-dev-gen` / `sayr-prod-gen`, then run `pnpm env:gen` and commit `env-keys.json`. If prod needs it: `pnpm env:gen:prod` and paste into Zerops **before merging**. If it's intentionally unset, explain it in `env-check.notes.json`.",
	);
}
if (newWithDefault.length) {
	md.push(
		"",
		`### ℹ️ New env vars in this PR that fall back to a default (${newWithDefault.length})`,
		"",
		...newWithDefault.map((k) => `- \`${k}\` → ${defaultsOf(k)}`),
		"",
		"Fine unset. Add to 1Password only if some environment needs a different value.",
	);
}
if (notInZerops.length) {
	md.push(
		"",
		`### ⚠️ In 1Password but missing from Zerops (${notInZerops.length})`,
		"",
		list(notInZerops),
		"",
		"Run `pnpm env:gen:prod` and paste `.env.zerops` into Zerops → Project → Environment variables → Secret.",
	);
}
if (zeropsOnly.length) {
	md.push(
		"",
		`### ⚠️ In Zerops but not in 1Password (${zeropsOnly.length})`,
		"",
		list(zeropsOnly),
		"",
		"Probably added in Zerops directly. Add it to 1Password, or the next paste will delete it.",
	);
}
if (!("keys" in zerops)) md.push("", `> Zerops comparison skipped: ${zerops.skipped}`);

const oldWithDefault = withDefault.filter((k) => !added.has(k));
if (oldGaps.length || oldWithDefault.length || noted.length || unused.length || staleNotes.length) {
	md.push("", "<details><summary>Pre-existing (not from this PR)</summary>", "");
	if (oldGaps.length) {
		md.push(`**⚠️ Read in code with no default, not in 1Password (${oldGaps.length})** — the code expects a value nothing provides:`, "");
		for (const k of oldGaps) md.push(`- \`${k}\` — ${where(sitesWithoutDefault(k)[0]!)}`);
		md.push("");
	}
	if (oldWithDefault.length) {
		md.push(`**Falls back to a default in code (${oldWithDefault.length})** — fine unset:`, "");
		for (const k of oldWithDefault) md.push(`- \`${k}\` → ${defaultsOf(k)}`);
		md.push("");
	}
	if (noted.length) {
		md.push(`**Known / intentional (${noted.length})** — from \`${NOTES_FILE}\`:`, "");
		for (const k of noted) md.push(`- \`${k}\` — ${notes.get(k)}`);
		md.push("");
	}
	if (unused.length) md.push(`**In 1Password, never read in code (${unused.length}):** ${list(unused)}`, "");
	if (staleNotes.length) md.push(`**Stale notes** (no longer read in code, or now in 1Password — remove from \`${NOTES_FILE}\`): ${list(staleNotes)}`, "");
	md.push("</details>");
}

const report = md.join("\n") + "\n";
if (out) await Bun.write(out, report);
else console.log(report);

// GitHub annotations on the exact lines that introduce new keys.
if (process.env.GITHUB_ACTIONS) {
	for (const k of newGaps) {
		const s = sitesWithoutDefault(k)[0]!;
		console.log(`::warning file=${s.file},line=${s.line}::${k} has no default and isn't in 1Password (env-keys.json)`);
	}
	for (const k of notInZerops) console.log(`::warning::${k} is in 1Password but missing from Zerops`);
	for (const k of zeropsOnly) console.log(`::warning::${k} is in Zerops but not in 1Password`);
}
console.error(
	`env-check: ${actionable} actionable · ${oldGaps.length} pre-existing gaps · ${withDefault.length} with defaults · ${noted.length} noted · ${unused.length} unused`,
);

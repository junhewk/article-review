/**
 * Test support: what the original Python core answered for the comparison tests.
 *
 * The kernels were ported from a Python core that no longer exists. Its answers were recorded
 * before it went: one gzipped JSON file per test file under test/oracle/, keyed by the SHA-256 of
 * each case's JSON text, with this checkout's path and each temporary directory written as
 * placeholders. A test sends the same cases it always did and is checked against the recorded
 * answer. A case with no recorded answer fails. New cases cannot be recorded: when a kernel's
 * behaviour changes on purpose, replace the affected comparison with an explicit assertion.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

export const repo = fileURLToPath(new URL("../..", import.meta.url));
// Readers report real paths. Where the temporary folder is a symlink (macOS: /var → /private/var),
// a test would get back a different path than the one its case named, so work under the real one.
process.env.TMPDIR = fs.realpathSync(os.tmpdir());
const stores = { repo: path.join(repo, "test", "oracle") };

/** Python's output for a command line a test ran (recorded, as the oracle's answers are). */
export const python = (args: string[], input?: string): string => replay([{ python: args, input: input ?? null }])[0] as string;

export const oracle = (cases: object[]): any[] => replay(cases);

/**
 * Like oracle, but a "core" case with raw: true answers {json}: the result as Python's json.dumps
 * text (ensure_ascii=False). Compare it with dumps(mine, { ensureAscii: false }); JSON.parse would
 * move integer-like keys to the front of an object and hide a difference in their order.
 */
export const oracleRaw = (cases: object[]): any[] => oracle(cases.map(c => ({ ...c, raw: true })));

/** The test file that asked, from the call stack: its recording's name. */
function caller(): string {
  for (const line of (new Error().stack ?? "").split("\n")) {
    const m = /((?:file:\/\/\/|[A-Za-z]:[\\/]|\/)[^\n()]+?\.test\.[cm]?[jt]s)/.exec(line);
    if (m) return path.relative(repo, m[1].startsWith("file://") ? fileURLToPath(m[1]) : m[1]);
  }
  throw Error("oracle: called from outside a test file");
}

/**
 * The paths in a case that change from one checkout or run to the next: this checkout, and each
 * temporary directory, in the order they appear. Keys and recorded answers hold <path:N> for them.
 */
const portable = (p: string) => process.platform === "win32" ? p.replaceAll("\\", "/") : p;
const drivePath = (p: string) => /^[A-Za-z]:[\\/]/.test(p);
const TMP = new RegExp(portable(os.tmpdir()).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "/[^/\"'\\\\\\s]+", "g");
function placesIn(text: string): string[] {
  return [portable(repo).replace(/\/$/, ""), ...new Set(text.match(TMP) ?? [])];
}
const encode = (text: string, places: string[]) => places.reduce((t, p, i) => t.split(p).join(`<path:${i}>`), text);
const decode = (text: string, places: string[]) => places.reduce((t, p, i) => t.split(`<path:${i}>`).join(p), text);

type Recording = Record<string, unknown>;
const loaded = new Map<string, Recording>();
function recordingFor(store: keyof typeof stores, test: string): [string, Recording] {
  const file = path.join(stores[store], test.replace(/[\\/]/g, "__") + ".json.gz");
  let got = loaded.get(file);
  if (!got) {
    got = fs.existsSync(file) ? JSON.parse(gunzipSync(fs.readFileSync(file)).toString("utf8")) as Recording : {};
    loaded.set(file, got);
  }
  return [file, got];
}

/**
 * What a batch of cases can see and change besides its text: the files in the temporary
 * directories it names. Their contents are part of each case's key (Python read them), and the
 * files Python wrote or removed were recorded with the answers and are written again on replay.
 */
function files(places: string[]): Map<string, Buffer> {
  const found = new Map<string, Buffer>();
  const walk = (at: string) => {
    let stat: fs.Stats;
    try { stat = fs.lstatSync(at); } catch { return; }
    if (stat.isDirectory()) for (const name of fs.readdirSync(at).sort()) walk(path.join(at, name));
    else if (stat.isFile()) found.set(portable(at), fs.readFileSync(at));
  };
  for (const place of places) walk(place);
  return found;
}
const digest = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

type Entry = { answer: unknown; wrote?: Record<string, string>; removed?: string[] };
type Batch = { store: keyof typeof stores; file: string; got: Recording; places: string[][]; keys: string[] };

function batch(cases: object[]): Batch {
  const test = caller(), store = "repo" as const;
  const [file, got] = recordingFor(store, test);
  // Only filesystem values change separators; regexes and manuscript text keep their bytes.
  const texts = cases.map(c => JSON.stringify(c, (_key, value) => {
    if (typeof value === "string" && drivePath(value)) return portable(value);
    if (value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).some(drivePath))
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [portable(key), item]));
    return value;
  })), places = texts.map(placesIn);
  const seen = files([...new Set(places.flatMap(p => p.slice(1)))].sort());
  const keys = texts.map((text, i) => {
    const state = [...seen].filter(([f]) => places[i].slice(1).some(p => f === p || f.startsWith(p + "/")))
      .map(([f, data]) => `${encode(f, places[i])} ${digest(data)}`);
    return digest(encode(text, places[i]) + (state.length ? "\n" + state.join("\n") : ""));
  });
  return { store, file, got, places, keys };
}

/**
 * Deliberate differences from the recorded answers, applied to each answer before a test compares
 * with it. Each entry names one change this repository made on purpose; nothing else differs.
 * `text` rewrites the answer's JSON text; `drop` removes object fields with these names at any depth.
 */
type Migration = { why: string; text?: (text: string) => string; drop?: string[] };
const MIGRATIONS: Migration[] = [
  { why: "skill texts go by /articlereviewer/ instead of /reviewtab/", text: text => text.replaceAll("/reviewtab/", "/articlereviewer/") },
  { why: "metadata lookups need no reviewer approval of each URL", text: text => text
    .replaceAll("Exact metadata URL changed; prepare and approve it again", "Exact metadata URL changed; prepare it again") },
  { why: "open-access locations are labelled not fetched, not awaiting approval", text: text => text
    .replaceAll("external_location_requires_approval", "external_location_not_fetched") },
  { why: "requests identify themselves as articlereviewer", text: text => text
    .replaceAll("closed-review-scholarly/1", "articlereviewer/0.1").replaceAll("closed-review (approved metadata)", "articlereviewer/0.1 (metadata lookup)") },
  { why: "no host execution policy (correction allowance, reserved or funded requests) and no unit budgets",
    drop: ["execution", "unitBudgetPolicy"] },
  { why: "no cap on scholarly lookups", drop: ["networkRemaining"] },
];
const DROPPED = new Set(MIGRATIONS.flatMap(m => m.drop ?? []));
const migrateText = (text: string) => MIGRATIONS.reduce((t, m) => m.text ? m.text(t) : t, text);

/** Remove dropped fields from a parsed answer. */
function dropFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(dropFields);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).filter(([k]) => !DROPPED.has(k)).map(([k, v]) => [k, dropFields(v)]));
  return value;
}

/**
 * Remove dropped fields from Python json.dumps text (default separators) without reparsing it into
 * objects, which would reorder integer-like keys: a small order-preserving reader and writer.
 */
function dropFromDumps(text: string): string {
  let at = 0;
  const space = () => { while (" \n\r\t".includes(text[at]) && at < text.length) at++; };
  const string = () => { const start = at++; while (text[at] !== '"') at += text[at] === "\\" ? 2 : 1; at++; return text.slice(start, at); };
  const value = (): string => {
    space();
    if (text[at] === "{") {
      at++; const parts: string[] = []; space();
      if (text[at] === "}") { at++; return "{}"; }
      for (;;) {
        space(); const key = string(); space(); at++; // ':'
        const item = value();
        if (!DROPPED.has(JSON.parse(key))) parts.push(`${key}: ${item}`);
        space(); if (text[at++] === "}") break;
      }
      return `{${parts.join(", ")}}`;
    }
    if (text[at] === "[") {
      at++; const items: string[] = []; space();
      if (text[at] === "]") { at++; return "[]"; }
      for (;;) { items.push(value()); space(); if (text[at++] === "]") break; }
      return `[${items.join(", ")}]`;
    }
    if (text[at] === '"') return string();
    const start = at; while (at < text.length && !",]} \n\r\t".includes(text[at])) at++;
    return text.slice(start, at);
  };
  return value();
}

function migrate(answer: unknown): unknown {
  if (!DROPPED.size) return answer;
  const raw = answer && typeof answer === "object" && !Array.isArray(answer) && typeof (answer as { json?: unknown }).json === "string";
  if (!raw) return dropFields(answer);
  const { json, ...rest } = answer as { json: string };
  return { ...(dropFields(rest) as object), json: dropFromDumps(json) };
}

function replay(cases: object[]): unknown[] {
  const b = batch(cases);
  const entries = b.keys.map((key, i) => {
    if (!Object.hasOwn(b.got, key)) {
      throw Error(`oracle: no recorded Python answer in ${path.relative(repo, b.file)} for ${JSON.stringify(cases[i]).slice(0, 160)} (or the files in its temporary directories are not the ones Python saw)`);
    }
    return b.got[key] as Entry;
  });
  // What Python wrote, as if it had run (every case of a batch holds the batch's files, written again).
  entries.forEach((e, i) => {
    for (const [f, data] of Object.entries(e.wrote ?? {})) { const at = decode(f, b.places[i]); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, Buffer.from(data, "base64")); }
    for (const f of e.removed ?? []) fs.rmSync(decode(f, b.places[i]), { force: true });
  });
  // A fresh copy, with this run's paths: a test may change what it was given.
  return entries.map((e, i) => e.answer === undefined ? e.answer : migrate(JSON.parse(migrateText(decode(JSON.stringify(e.answer), b.places[i])),
    (key, value) => process.platform === "win32" && typeof value === "string"
      ? value.replace(/\b[A-Za-z]:\/[^\s"'<>]+/g, p => key === "json" ? JSON.stringify(path.normalize(p)).slice(1, -1) : path.normalize(p)) : value)));
}

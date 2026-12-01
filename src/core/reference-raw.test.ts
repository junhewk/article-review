/** Stage 6b against the Python core: reference_raw's bounded reader of saved replies, here and in crp_core. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, test } from "node:test";
import { oracleRaw, python } from "./oracle.ts";
import { CorrectableToolInput, ReviewError } from "./errors.ts";
import { dumps } from "./compat/json.ts";
import * as raw from "./reference-raw.ts";
import { fresh } from "./python-values.ts";

type Obj = Record<string, any>;
type Got = { json?: string; value?: any; error?: string; type?: string; details?: string };
const text = (v: unknown) => dumps(v, { ensureAscii: false });

function mine(run: () => unknown): Got {
  try {
    const value = run();
    return { json: text(value === undefined ? null : value), value };
  } catch (e) {
    if (e instanceof CorrectableToolInput) return { error: e.message, type: "CorrectableToolInput", details: text(e.details) };
    if (e instanceof ReviewError) return { error: e.message, type: "ReviewError" };
    return { type: "other" };
  }
}
const theirs = (r: any): Got => "json" in r ? { json: r.json }
  : r.type === "CorrectableToolInput" ? { error: r.error, type: r.type, details: text(r.details) }
    : r.type === "ReviewError" ? { error: r.error, type: r.type } : { type: "other" };

let compared = 0;
/** Each call runs here at once; check() sends all of them to Python in one batch. */
class Run {
  private steps: { fn: string; kw: Obj; got: Got; label: string }[] = [];
  call(fn: string, kw: Obj, run: (kw: Obj) => unknown, label = fn): Got {
    const got = mine(() => run(fresh(kw)));
    this.steps.push({ fn, kw: fresh(kw), got, label: `${this.steps.length} ${label}` });
    return got;
  }
  ok(fn: string, kw: Obj, run: (kw: Obj) => unknown, label = fn): any {
    const got = this.call(fn, kw, run, label);
    assert.ok("json" in got, `${label}: ${got.error ?? got.type}`);
    return got.value;
  }
  fails(fn: string, kw: Obj, run: (kw: Obj) => unknown, error: string | null, label = `${fn} ${error}`, type = "ReviewError"): Got {
    const got = this.call(fn, kw, run, label);
    assert.ok(!("json" in got), `${label} should fail`);
    if (error !== null) assert.deepEqual([got.type, got.error], [type, error], label);
    else assert.equal(got.type, "other", label);
    return got;
  }
  check(): void {
    const want = oracleRaw(this.steps.map(s => ({ op: "core", module: "reference_raw", function: s.fn, args: [], kwargs: s.kw }))).map(theirs);
    this.steps.forEach((s, i) => {
      const { value: _value, ...got } = s.got;
      assert.deepEqual(got, want[i], s.label);
    });
    compared += this.steps.length;
  }
}

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const authorize = (kw: Obj) => raw.authorize(kw.state, kw.job, kw.link, kw.name, kw.params);
const read = (kw: Obj) => raw.readResponse(kw.record, kw.name, kw.params, kw.response);
const catalog = (kw: Obj) => raw.catalog(kw.state, kw.job, kw.link);

/** The pytest sample: 32 authors, an unknown field, a no-break space; plus emoji, decomposed é and a conjoining jamo. */
function sample(extra: Obj = {}): [Obj, Obj] {
  const body = dumps({
    author: [{ name: "단체 저자" }, ...Array.from({ length: 31 }, (_, i) => ({ family: `Author ${i}` }))],
    unknown: "원자료 ’\u00a0조건", date: { online: 2020, print: 2021 },
    note: "😀 Émile e\u0301tude 하ᅡ 🧪🧪 끝", ...extra,
  }, { ensureAscii: false });
  const response = { outcome: "complete", body, sha256: sha(body) };
  const row = { id: "lookup-1", jobId: "j1", status: "candidates",
    request: { kind: "metadata", provider: "crossref", referenceId: "ref-0001" },
    response: { outcome: "complete", sha256: response.sha256 } };
  return [row, response];
}

/** Lookups owned in each way reference_raw allows, and some it does not. */
function lookups(): Obj[] {
  const [row] = sample();
  const env = (n: number) => ({ outcome: "complete", sha256: `h${n}`, contentType: n % 2 ? "application/json" : "application/xml" });
  return [
    row,
    // Another job's lookup for a bound candidate (req.candidateId in the bindings).
    { id: "lookup-2", jobId: "j2", status: "complete", request: { kind: "fulltext", provider: "pmc", referenceId: "ref-0001", candidateId: "cand-b" }, response: env(2) },
    // Another job's lookup whose candidates include a bound one.
    { id: "10", jobId: "j2", status: "candidates", request: { kind: "metadata", provider: "openalex", referenceId: "ref-0002" },
      candidates: [{ id: "cand-a", referenceId: "ref-0002" }, { id: "cand-z", referenceId: "ref-0002" }], response: env(3) },
    // No referenceId: the reference comes from the candidate it names.
    { id: "lookup-😀", jobId: "j1", status: "complete", request: { kind: "fulltext", provider: "crossref", referenceId: "", candidateId: "cand-a" }, response: env(4) },
    { id: "lookup-5", jobId: "j1", status: "pending", request: { kind: "metadata", provider: "crossref", referenceId: "ref-0001" } },
    { id: "lookup-6", jobId: "j1", status: "complete", request: { kind: "metadata", provider: "crossref", referenceId: "ref-0003" }, response: env(6) },
    { id: "lookup-7", jobId: "j1", status: "complete", request: { kind: "metadata", provider: "crossref", candidateId: "nowhere" }, response: env(7) },
    { id: "2", jobId: "j3", status: "complete", request: { kind: "metadata", provider: "crossref", referenceId: "ref-0002", candidateId: "cand-q" }, response: { sha256: null } },
  ];
}
const JOBS: Obj[] = [
  { id: "j1", bindings: {} },
  { id: "j1", bindings: { "ref-0001": { candidateId: "cand-b" }, "ref-0002": { candidateId: "cand-a" }, "ref-0009": { candidateId: "cand-q" } } },
  { id: "other", bindings: { "ref-0002": { candidateId: "cand-q" } } },
];
const LINKS: Obj[] = [{ referenceIds: ["ref-0001"] }, { referenceIds: ["ref-0001", "ref-0002"] }, { referenceIds: [] }, { referenceIds: ["ref-0002"] }];
const READ = { lookupId: "lookup-1", offset: 0, length: 10 };
const SEARCH = { lookupId: "lookup-1", query: "Author", after: 0 };

test("the tool specs are Python's, byte for byte", () => {
  const theirs = python(["-c", "import json; from crp_core import reference_raw as r; print(json.dumps(r.TOOLS, ensure_ascii=False))"]).trim();
  assert.equal(text(raw.TOOLS), theirs);
});

test("the catalog and scope match Python for every way a lookup is owned", () => {
  const run = new Run();
  const state = { lookups: lookups() };
  for (const [j, job] of JOBS.entries()) for (const [l, link] of LINKS.entries()) {
    run.ok("catalog", { state, job, link }, catalog, `catalog job ${j} link ${l}`);
    run.ok("scoped_records", { state, job, link }, kw => raw.scopedRecords(kw.state, kw.job, kw.link), `scoped job ${j} link ${l}`);
  }
  assert.deepEqual(raw.catalog(state, JOBS[1], LINKS[1]).map(r => r.lookupId), ["lookup-1", "lookup-2", "10", "lookup-😀"]);
  // Malformed state fails as Python's does.
  for (const [label, bad] of [["bindings list", { state, job: { id: "j1", bindings: [] }, link: LINKS[0] }],
    ["no lookups", { state: {}, job: JOBS[0], link: LINKS[0] }],
    ["row without request", { state: { lookups: [{ id: "x", jobId: "j1" }] }, job: JOBS[0], link: LINKS[0] }],
    ["candidates null", { state: { lookups: [{ ...lookups()[0], candidates: null }] }, job: JOBS[0], link: LINKS[0] }],
    ["unhashable candidate", { state: { lookups: [{ ...lookups()[0], jobId: "j9", request: { referenceId: "ref-0001", candidateId: ["x"] } }] }, job: JOBS[1], link: LINKS[0] }],
    ["unhashable reference", { state: { lookups: [{ ...lookups()[0], request: { referenceId: ["ref-0001"] } }] }, job: JOBS[0], link: LINKS[0] }],
    ["catalog without provider", { state: { lookups: [{ ...lookups()[0], request: { referenceId: "ref-0001" } }] }, job: JOBS[0], link: LINKS[0] }],
  ] as [string, Obj][]) run.fails("catalog", bad, catalog, null, label);
  run.check();
});

test("authorize refuses every malformed argument with Python's message, in Python's order", () => {
  const run = new Run();
  const state = { lookups: lookups() }, job = JOBS[1], link = LINKS[1];
  const kw = (name: unknown, params: unknown) => ({ state, job, link, name, params });
  const row = run.ok("authorize", kw("read_scholarly_response", READ), authorize, "read in scope");
  assert.equal(row.id, "lookup-1");
  run.ok("authorize", kw("search_scholarly_response", { ...SEARCH, lookupId: "10" }), authorize, "search a candidate's lookup");
  run.ok("authorize", kw("read_scholarly_response", { length: 16000, offset: 10 ** 9, lookupId: "lookup-😀" }), authorize, "bounds inclusive");
  const ARGS = "Invalid raw response tool arguments", BOUNDS = "Raw response offsets and lengths must be bounded integers", IDQ = "Invalid raw response identifier or query";
  const refusals: [unknown, unknown, string | null, string][] = [
    ["read_reference", READ, ARGS, "unknown tool"],
    [null, READ, ARGS, "no tool name"],
    ["read_scholarly_response", SEARCH, ARGS, "the other tool's arguments"],
    ["read_scholarly_response", { ...READ, extra: 1 }, ARGS, "extra key"],
    ["read_scholarly_response", { lookupId: "lookup-1", offset: 0 }, ARGS, "missing key"],
    ["read_scholarly_response", ["lookupId", "offset"], ARGS, "a list of other keys"],
    ["read_scholarly_response", ["lookupId", "offset", "length"], null, "a list of the keys"],
    ["read_scholarly_response", "lookupId", ARGS, "a string"],
    ["read_scholarly_response", null, null, "no arguments"],
    ["read_scholarly_response", [{}], null, "a list of dicts"],
    ...([true, false, -1, 1.5, "0", null, 10 ** 9 + 1] as unknown[]).map((offset): [unknown, unknown, string | null, string] => ["read_scholarly_response", { ...READ, offset }, BOUNDS, `offset ${JSON.stringify(offset)}`]),
    ...([0, 16001, true, 2.5, -3, "10"] as unknown[]).map((length): [unknown, unknown, string | null, string] => ["read_scholarly_response", { ...READ, length }, BOUNDS, `length ${JSON.stringify(length)}`]),
    ...([true, -1, 10 ** 9 + 1, null] as unknown[]).map((after): [unknown, unknown, string | null, string] => ["search_scholarly_response", { ...SEARCH, after }, BOUNDS, `after ${JSON.stringify(after)}`]),
    ...(["", "x".repeat(201), "😀".repeat(201), 5, null, ["Author"]] as unknown[]).map((query): [unknown, unknown, string | null, string] => ["search_scholarly_response", { ...SEARCH, query }, IDQ, `query ${String(query).slice(0, 5)}`]),
    ...(["", "x".repeat(81), "😀".repeat(81), 1, null] as unknown[]).map((lookupId): [unknown, unknown, string | null, string] => ["read_scholarly_response", { ...READ, lookupId }, IDQ, `lookupId ${String(lookupId).slice(0, 5)}`]),
    // Keys are checked in the schema's order: the identifier before the offsets, the query before after.
    ["read_scholarly_response", { length: 0, offset: -1, lookupId: "" }, IDQ, "identifier first"],
    ["read_scholarly_response", { lookupId: "lookup-1", length: 0, offset: true }, BOUNDS, "offset before length"],
    ["search_scholarly_response", { after: -1, query: "", lookupId: "lookup-1" }, IDQ, "query before after"],
  ];
  for (const [name, params, error, label] of refusals) run.fails("authorize", kw(name, params), authorize, error, label);
  // Accepted lengths: 200 emoji, 80 emoji, a blank id (no strip), then outside the task.
  run.ok("authorize", kw("search_scholarly_response", { ...SEARCH, query: "😀".repeat(200) }), authorize, "200 emoji query");
  for (const lookupId of [" ", "😀".repeat(80), "x".repeat(80), "lookup-5", "lookup-6", "lookup-7", "2", "../outside", "lookup-1/../10"]) {
    const got = run.fails("authorize", kw("read_scholarly_response", { ...READ, lookupId }), authorize, "Raw response is outside this citation task", `outside ${lookupId.slice(0, 12)}`, "CorrectableToolInput");
    assert.deepEqual(JSON.parse(got.details!), { lookupId, lookupIds: ["lookup-1", "lookup-2", "10", "lookup-😀"] });
  }
  run.check();
});

test("wrong job, wrong reference and path-like ids cannot escape the reader (test_reference_raw)", () => {
  const run = new Run();
  const [record] = sample();
  const state = { lookups: [record] };
  const params = { lookupId: "lookup-1", offset: 0, length: 10 };
  const cases: [Obj, Obj, Obj, string[]][] = [
    [{ id: "other", bindings: {} }, { referenceIds: ["ref-0001"] }, params, []],
    [{ id: "j1", bindings: {} }, { referenceIds: ["ref-0002"] }, params, []],
    [{ id: "j1", bindings: {} }, { referenceIds: ["ref-0001"] }, { ...params, lookupId: "../outside" }, ["lookup-1"]],
  ];
  for (const [i, [job, link, values, inScope]] of cases.entries()) {
    const got = run.fails("authorize", { state, job, link, name: "read_scholarly_response", params: values }, authorize,
      "Raw response is outside this citation task", `escape ${i}`, "CorrectableToolInput");
    assert.deepEqual(JSON.parse(got.details!), { lookupId: values.lookupId, lookupIds: inScope });
  }
  for (const [offset, length] of [[true, 10], [-1, 10], [0, 16001], [0, 0]]) {
    run.fails("authorize", { state, job: { id: "j1", bindings: {} }, link: { referenceIds: ["ref-0001"] }, name: "read_scholarly_response",
      params: { lookupId: "lookup-1", offset, length } }, authorize, "Raw response offsets and lengths must be bounded integers", `bounds ${offset} ${length}`);
  }
  run.check();
});

test("paging reads every code point of a saved body exactly once, as Python does", () => {
  const run = new Run();
  const [record, response] = sample();
  const before = fresh(response);
  const total = [...response.body].length;
  for (const length of [101, 37, 16000]) {
    const pages: string[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const [result, receipt] = run.ok("read_response", { record, name: "read_scholarly_response", params: { offset, length, lookupId: "lookup-1" }, response }, read, `page ${length} at ${offset}`);
      assert.equal(receipt.bodyReadCredit, false);
      assert.equal(result.total, total);
      pages.push(result.text);
      offset = result.next;
    }
    assert.equal(pages.join(""), response.body);
  }
  assert.ok(response.body.includes("Author 30") && response.body.includes("원자료 ’\u00a0조건"));
  assert.deepEqual(response, before);
  // Offsets past emoji and combining text; the end; beyond it.
  const at = (s: string) => [...response.body].indexOf(s);
  for (const offset of [at("😀"), at("😀") + 1, at("\u0301"), at("ᅡ"), at("🧪") + 1, total - 3, total - 1, total])
    run.ok("read_response", { record, name: "read_scholarly_response", params: { lookupId: "lookup-1", offset, length: 5 }, response }, read, `offset ${offset}`);
  run.fails("read_response", { record, name: "read_scholarly_response", params: { lookupId: "lookup-1", offset: total + 1, length: 5 }, response }, read, "Raw response offset exceeds its length");
  // Called without authorize: Python's arithmetic and slicing on what it is given.
  for (const [offset, length, label] of [[true, 3, "bool offset"], [-4, 10, "negative offset"], [-400, 5, "far negative"], [2, -1, "negative length"], [0, total + 50, "past the end"]] as [unknown, unknown, string][])
    run.ok("read_response", { record, name: "read_scholarly_response", params: { offset, length }, response }, read, label);
  for (const [offset, length, label] of [[1.5, 3, "float offset"], [0, 2.5, "float length"], ["0", 3, "string offset"], [0, null, "null length"], [null, 3, "null offset"]] as [unknown, unknown, string][])
    run.fails("read_response", { record, name: "read_scholarly_response", params: { offset, length }, response }, read, null, label);
  run.fails("read_response", { record, name: "read_scholarly_response", params: { length: 3 }, response }, read, null, "no offset");
  run.check();
});

test("search returns code-point offsets and snippets, and neither a miss nor a hit is evidence", () => {
  const run = new Run();
  const [record, response] = sample({ tail: "aaaa 😀aa 😀" });
  const total = [...response.body].length;
  const search = (query: unknown, after: unknown, label: string, name = "search_scholarly_response") =>
    run.ok("read_response", { record, name, params: { lookupId: "lookup-1", query, after }, response }, read, label);
  // Follow next until it ends.
  let after: number | null = 0, rounds = 0;
  while (after !== null) {
    const [result] = search("Author", after, `Author after ${after}`);
    if (rounds === 0) {
      assert.equal(result.matches.length, 10);
      const hit = result.matches[0];
      assert.equal([...response.body].slice(hit.offset, hit.end).join(""), "Author");
    }
    after = result.next;
    rounds++;
  }
  assert.ok(rounds >= 4);
  const [miss] = search("NONEXISTENT FIELD", 0, "no hit");
  assert.deepEqual(miss.matches, []);
  assert.equal(miss.bodyReadCredit, false);
  for (const [query, from, label] of [["😀", 0, "emoji"], ["aa", 0, "non-overlapping"], ["e\u0301", 0, "combining"], ["하ᅡ", 0, "jamo"], ["\u0301tude", 0, "after a combining mark"],
    ["{", 0, "the first character"], ["}", 0, "the last character"], ["😀", total, "after == total"], ["", 0, "an empty query"], ["", total, "empty at the end"],
    ["Author", -30, "negative after"], ["Author", -4000, "far negative after"], ["aa", true, "bool after"]] as [string, unknown, string][]) search(query, from, label);
  // A lone surrogate never matches half of a pair. Not sent to Python: its receipt repeats the
  // query, and oracle.py cannot write a lone surrogate in its UTF-8 answer.
  assert.deepEqual(raw.readResponse(record, "search_scholarly_response", { query: "\ud83d", after: 0 }, response)[0].matches, []);
  search("Author", 0, "another tool name searches", "something_else");
  run.fails("read_response", { record, name: "search_scholarly_response", params: { query: "x", after: total + 1 }, response }, read, "Raw search offset exceeds its length");
  for (const [query, from, label] of [[5, 0, "number query"], [null, 0, "null query"], ["x", 1.5, "float after"], ["x", null, "null after"], ["x", "0", "string after"]] as [unknown, unknown, string][])
    run.fails("read_response", { record, name: "search_scholarly_response", params: { query, after: from }, response }, read, null, label);
  run.check();
});

test("a changed body, envelope or hash is refused, as test_reference_raw checks", () => {
  const run = new Run();
  const [record, response] = sample();
  const params = { offset: 0, length: 10 };
  const go = (rec: Obj, resp: unknown, label: string, error: string | null) => error === "ok"
    ? run.ok("read_response", { record: rec, name: "read_scholarly_response", params, response: resp }, read, label)
    : run.fails("read_response", { record: rec, name: "read_scholarly_response", params, response: resp }, read, error, label);
  go(record, { ...response, body: response.body + " " }, "body changed", "Saved raw response body hash changed or is unavailable");
  go(record, { ...response, outcome: "empty" }, "envelope changed", "Saved raw response envelope changed");
  go(record, { ...response, extra: null }, "envelope key added", "Saved raw response envelope changed");
  go(record, { body: response.body, sha256: response.sha256, outcome: "complete" }, "envelope reordered", "ok");
  go(record, { ...response, body: 5 }, "body not a string", "Saved raw response is missing");
  go(record, { outcome: "complete", sha256: response.sha256 }, "no body", "Saved raw response is missing");
  go(record, [response], "not a dict", "Saved raw response is missing");
  go(record, null, "none", "Saved raw response is missing");
  go({ ...record, bodySha256: response.sha256, response: { outcome: "complete", sha256: "stale" } }, { ...response, sha256: "stale" }, "record hash first", "ok");
  go({ ...record, bodySha256: "", response: record.response }, response, "empty record hash falls back", "ok");
  go({ ...record, bodySha256: "wrong" }, response, "wrong record hash", "Saved raw response body hash changed or is unavailable");
  go({ ...record, response: { outcome: "complete" } }, { outcome: "complete", body: response.body }, "no hash", "Saved raw response body hash changed or is unavailable");
  go({ ...record, response: { outcome: "complete", sha256: 1 } }, { outcome: "complete", body: response.body, sha256: 1 }, "numeric hash", "Saved raw response body hash changed or is unavailable");
  go({ ...record, response: { outcome: "complete", sha256: sha("\ud800") } }, { outcome: "complete", body: "\ud800", sha256: sha("\ud800") }, "a lone surrogate body", null);
  go({ ...record, response: { outcome: "\udc00" } }, { outcome: "\udc00", body: "x" }, "a lone surrogate envelope", null);
  go({ id: "lookup-1" }, response, "record without response", null);
  // Receipts keep the arguments as given.
  const [, receipt] = go(record, response, "receipt", "ok") as unknown as [Obj, Obj];
  assert.deepEqual(receipt, { lookupId: "lookup-1", bodySha256: response.sha256, tool: "read_scholarly_response", arguments: params, bodyReadCredit: false });
  run.check();
});

after(() => { if (compared) assert.ok(compared > 150, `only ${compared} compared calls`); });

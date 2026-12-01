/**
 * Stage 6 against the Python core: reference_review (with its approved lookup, stubbed on both
 * sides so neither uses the network), reference_selections, reference_navigation and
 * reference_skill, here and in crp_core.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { oracleRaw, python, repo } from "./oracle.ts";
import { createHash } from "node:crypto";
import { CorrectableToolInput, ReviewError } from "./errors.ts";
import { dumps } from "./compat/json.ts";
import * as review from "./reference-review.ts";
import * as selections from "./reference-selections.ts";
import * as navigation from "./reference-navigation.ts";
import { referenceSkill } from "./reference-skill.ts";
import { fresh } from "./python-values.ts";

type Obj = Record<string, any>;
type Got = { json?: string; value?: any; error?: string; type?: string; details?: string };
const text = (v: unknown) => dumps(v, { ensureAscii: false });
const last = (rows: any[]) => rows[rows.length - 1];

async function mine(run: () => unknown): Promise<Got> {
  try {
    const value = await run();
    return { json: text(value), value };
  } catch (e) {
    if (e instanceof CorrectableToolInput) return { error: e.message, type: "CorrectableToolInput", details: text(e.details) };
    if (e instanceof ReviewError) return { error: e.message, type: "ReviewError" };
    return { type: "other" };
  }
}
const theirs = (r: any): Got => "json" in r ? { json: r.json }
  : r.type === "CorrectableToolInput" ? { error: r.error, type: r.type, details: text(r.details) }
    : r.type === "ReviewError" ? { error: r.error, type: r.type } : { type: "other" };

// httpx's reason phrases for the statuses the stubs answer with.
const PHRASES: Record<number, string> = { 200: "OK", 201: "Created", 302: "Found", 307: "Temporary Redirect", 404: "Not Found", 500: "Internal Server Error", 503: "Service Unavailable" };
type Answer = { status?: number; headers?: Obj; json?: unknown; body?: string; raise?: string };
const requests: [string, RequestInit][] = [];
/** The stub for fetch, answering as oracle.py's httpx stub does; it records every request. */
const stubFetch = (answers: Record<string, Answer>): review.Fetch => (async (url: string | URL | Request, init?: RequestInit) => {
  requests.push([String(url), init ?? {}]);
  const reply = answers[String(url)];
  if (!reply) throw new Error(`no answer for ${url}`);
  if (reply.raise !== undefined) throw new Error(reply.raise);
  const status = reply.status ?? 200;
  return new Response(reply.body ?? JSON.stringify(reply.json ?? null), { status, statusText: PHRASES[status], headers: reply.headers ?? {} });
}) as review.Fetch;
// No test reaches the network: a fetch without a stub fails.
review.setLookupFetch((async () => { throw new Error("network use in a test"); }) as unknown as review.Fetch);
after(() => review.setLookupFetch(null));

type Stubs = { httpx?: Record<string, Answer>; opened?: Record<string, Obj> };
let compared = 0;
/** A trajectory: each call runs here at once, and check() sends all of them to Python in one batch. */
class Run {
  private steps: { module: string; fn: string; kw: Obj; stubs: Stubs; got: Got; label: string }[] = [];
  async call(module: string, fn: string, kw: Obj, run: () => unknown, label = fn, stubs: Stubs = {}): Promise<Got> {
    if (stubs.httpx) review.setLookupFetch(stubFetch(stubs.httpx));
    if (stubs.opened) review.setPdfOpener(p => { if (!(p in stubs.opened!)) throw new Error(`no parse for ${p}`); return fresh(stubs.opened![p]); });
    const got = await mine(() => run());
    review.setPdfOpener(null);
    review.setLookupFetch((async () => { throw new Error("network use in a test"); }) as unknown as review.Fetch);
    this.steps.push({ module, fn, kw: fresh(kw), stubs, got, label: `${this.steps.length} ${label}` });
    return got;
  }
  /** A sidecar method of reference_review, through its methods table. */
  m(fn: string, kw: Obj, label = fn, stubs: Stubs = {}) { return this.call("reference_review", fn, kw, () => review.methods[fn].run(fresh(kw)), label, stubs); }
  async ok(fn: string, kw: Obj, label = fn, stubs: Stubs = {}): Promise<any> {
    const got = await this.m(fn, kw, label, stubs);
    assert.ok("json" in got, `${label}: ${got.error ?? got.type}`);
    return got.value;
  }
  async fails(fn: string, kw: Obj, error: string | null, label = `${fn} ${error}`, stubs: Stubs = {}): Promise<Got> {
    const got = await this.m(fn, kw, label, stubs);
    assert.ok(!("json" in got), `${label} should fail`);
    if (error !== null) assert.deepEqual([got.type, got.error], ["ReviewError", error], label);
    else assert.equal(got.type, "other", label);
    return got;
  }
  check(): void {
    const want = oracleRaw(this.steps.map(s => ({ op: "core", module: s.module, function: s.fn, args: [], kwargs: s.kw, ...s.stubs }))).map(theirs);
    this.steps.forEach((s, i) => {
      const { value: _value, ...got } = s.got;
      assert.deepEqual(got, want[i], s.label);
    });
    compared += this.steps.length;
  }
}

const TEXTS = [
  "Introduction",
  "표지 개선은 길찾기를 돕지만 효과는 대상과 환경에 따라 다르다 [1,2].",
  "참고문헌",
  "[1] Smith J. Road markings. Test Journal. 2020;1:1-3. doi:10.1234/test-one",
  "[2] Jones K. Navigation. Test Journal. 2021;2:4-6. doi:10.1234/test-two",
  "😀 Émile 하ᅡ: 두 번째 인용 문장 [2].",
];
const doc = { sha256: "synthetic-reference-review", segments: TEXTS.map((t, i) => ({ segment_id: i === 5 ? "10" : `s${i}`, locator: `p:${i}`, kind: "paragraph", text: t })) };
const moved = { ...doc, sha256: "other" };
const claim = (blockId = "s1", quote = TEXTS[1]) => ({ blockId, quote });
const link = (over: Obj = {}) => ({ id: "l1", claim: claim(), referenceIds: ["ref-0001"], priority: "priority", reason: "선택한 인용 문장", ...over });
const crossrefPayload = (doi: string, abstract: string | null = "Signs helped navigation in one setting.", over: Obj = {}) => ({ message: {
  DOI: doi, title: ["Road markings"], author: [{ given: "J", family: "Smith" }, { family: "Other" }, "x", { given: 5 }].slice(0, over.badAuthor ? 4 : 2),
  published: { "date-parts": [[2020]] }, ...(abstract === null ? {} : { abstract: `<jats:p>${abstract}</jats:p>` }), ...over.message } });

/** Start, link and confirm, as the pytest fixture does; two references when `two`. */
async function linked(run: Run, two = false): Promise<Obj> {
  let state = await run.ok("reference_start", { document: doc });
  state = await run.ok("reference_link", { document: doc, state, params: link(two ? { referenceIds: ["ref-0001", "ref-0002"] } : {}) });
  return run.ok("reference_confirm_link", { document: doc, state, link_id: "l1", version: 1 });
}
/** A crossref lookup answered with payload, and the reviewer's choice of its first candidate. */
async function identity(run: Run, state: Obj, rid: string, payload: Obj): Promise<Obj> {
  state = await run.ok("reference_lookup_prepare", { document: doc, state, reference_id: rid, provider: "crossref" });
  const lookup = last(state.lookups);
  state = await run.ok("reference_lookup_result", { document: doc, state, lookup_id: lookup.id, url: lookup.url, approval: "Reviewer approved this exact URL", payload });
  return run.ok("reference_choose_identity", { document: doc, state, reference_id: rid, lookup_id: lookup.id, candidate_key: last(state.lookups).candidates[0].key, reason: "제목, 저자, 연도를 대조했다." });
}
const assessment = (rid: string, source: Obj, verdict = "partial", quote = source.blocks[0].text) => ({ verdict, reason: "주장의 범위를 대조했다.", limits: "읽은 구절의 판단",
  coverage: [{ referenceId: rid, verdict, reason: "조건부 지지", evidence: [{ sourceId: source.id, blockId: source.blocks[0].id, quote }] }] });

test("start, links and their confirmation match Python, with every ReviewError", async () => {
  const run = new Run();
  let state = await run.ok("reference_start", { document: doc });
  assert.deepEqual(state.entries[0].dois, ["10.1234/test-one"]);
  await run.fails("reference_link", { document: moved, state, params: link() }, "Reference workspace or manuscript changed");
  await run.fails("reference_link", { document: doc, state: { ...state, version: "old" }, params: link() }, "Reference workspace or manuscript changed");
  await run.fails("reference_link", { document: doc, state, params: { ...link(), extra: 1 } }, "Unexpected tool fields");
  await run.fails("reference_link", { document: doc, state, params: link({ priority: "urgent" }) }, "Unknown tool value");
  await run.fails("reference_link", { document: doc, state, params: link({ claim: claim("s1", "Invented claim") }) }, "Manuscript quote must match its exact source block");
  await run.fails("reference_link", { document: doc, state, params: link({ claim: claim("missing", "표지") }) }, "Manuscript quote must match its exact source block");
  await run.fails("reference_link", { document: doc, state, params: link({ claim: claim("s1", "   ") }) }, "Missing or oversized text");
  await run.fails("reference_link", { document: doc, state, params: link({ referenceIds: [] }) }, "Choose unique reference IDs for this exact claim");
  await run.fails("reference_link", { document: doc, state, params: link({ referenceIds: ["ref-0001", "ref-0001"] }) }, "Choose unique reference IDs for this exact claim");
  await run.fails("reference_link", { document: doc, state, params: link({ referenceIds: ["ref-0009"] }) }, "Unknown reference");
  await run.fails("reference_link", { document: doc, state, params: link({ referenceIds: Array.from({ length: 9 }, (_, i) => `r${i}`) }) }, "Tool array too large");
  state = await run.ok("reference_link", { document: doc, state, params: link() });
  // An emoji before the quote; a combining Hangul vowel inside it.
  state = await run.ok("reference_link", { document: doc, state, params: link({ id: "l2", claim: claim("10", "Émile 하ᅡ: 두 번째"), referenceIds: ["ref-0002"], priority: "normal" }) });
  await run.fails("reference_link", { document: doc, state, params: link(), actor: "model" }, "Model cannot overwrite an existing citation link");
  state = await run.ok("reference_link", { document: doc, state, params: link({ reason: "수정된 이유" }) }, "link v2");
  state = await run.ok("reference_link", { document: doc, state, params: link({ id: "l3" }), actor: "model" }, "model link");
  await run.fails("reference_confirm_link", { document: doc, state, link_id: "l1", version: 1 }, "Citation link changed");
  await run.fails("reference_confirm_link", { document: doc, state, link_id: "nope", version: 1 }, "Citation link changed");
  await run.fails("reference_confirm_link", { document: moved, state, link_id: "l1", version: 2 }, "Reference workspace or manuscript changed");
  state = await run.ok("reference_confirm_link", { document: doc, state, link_id: "l1", version: 2 });
  state = await run.ok("reference_confirm_link", { document: doc, state, link_id: "l2", version: true }, "version True as 1");
  await run.fails("reference_task", { document: doc, state, mode: "reference_abstract", link_id: "l3" }, "Confirm an unchanged citation link before assessing its sources");
  await run.fails("reference_task", { document: doc, state, mode: "reference_abstract", link_id: "l1" }, "No confirmed source content is available for this comparison");
  await run.fails("reference_task", { document: doc, state, mode: "reference_pdf", link_id: "l1" }, "No confirmed source content is available for this comparison");
  await run.fails("reference_task", { document: doc, state, mode: "other" }, "Unknown reference task");
  await run.fails("reference_task", { document: moved, state, mode: "reference_index" }, "Reference workspace or manuscript changed");
  await run.fails("reference_task", { document: doc, state, mode: "reference_index", language: "fr" }, "unsupported review language 'fr'");
  await run.fails("reference_start", { document: { sha256: "x", segments: [{ text: "no locator" }] } }, null);
  run.check();
});

test("lookups: preparation, the exact URL, the stubbed fetch and its failures, results and identity", async () => {
  const run = new Run();
  let state = await linked(run);
  for (const [rid, provider, mode, error] of [["ref-0009", "crossref", "doi_first", "Unknown reference"], ["ref-0001", "pubmed", "doi_first", "Only Crossref and OpenAlex metadata are supported"],
    ["ref-0001", "crossref", "title", "Unknown metadata search mode"], ["ref-0001", "crossref", null, "Unknown metadata search mode"]] as const) {
    await run.fails("reference_lookup_prepare", { document: doc, state, reference_id: rid, provider, search_mode: mode }, error);
  }
  state = await run.ok("reference_lookup_prepare", { document: doc, state, reference_id: "ref-0001", provider: "crossref" });
  state = await run.ok("reference_lookup_prepare", { document: doc, state, reference_id: "ref-0001", provider: "crossref", search_mode: "bibliography" });
  state = await run.ok("reference_lookup_prepare", { document: doc, state, reference_id: "ref-0002", provider: "openalex" });
  state = await run.ok("reference_lookup_prepare", { document: doc, state, reference_id: "ref-0002", provider: "openalex", search_mode: "bibliography" });
  for (let i = 0; i < 5; i++) state = await run.ok("reference_lookup_prepare", { document: doc, state, reference_id: "ref-0001", provider: "crossref" }, `prepare ${5 + i}`);
  const L = (n: number) => state.lookups[n - 1];
  assert.ok(L(1).url.includes("test-one") && !L(1).query.includes("표지"));
  assert.ok(L(2).url.includes("query.bibliographic="));

  // Every check comes before a request: none of these reaches the stub.
  const before = requests.length;
  const answers = { [L(1).url]: { json: crossrefPayload("10.1234/test-one") } };
  for (const [kw, error] of [
    [{ lookup_id: "lookup-1", url: L(1).url + "x", approval: "approved" }, "Exact metadata URL changed; prepare it again"],
    [{ lookup_id: "lookup-1", url: L(2).url, approval: "approved" }, "Exact metadata URL changed; prepare it again"],
    [{ lookup_id: "lookup-99", url: L(1).url, approval: "approved" }, "Unknown metadata request"]] as const) {
    await run.fails("reference_lookup_fetch", { document: doc, state, ...kw }, error, `fetch refused: ${error}`, { httpx: answers });
  }
  const tampered = fresh(state);
  tampered.lookups[0].url = "http://127.0.0.1/private";
  await run.fails("reference_lookup_fetch", { document: doc, state: tampered, lookup_id: "lookup-1", url: "http://127.0.0.1/private", approval: "approved" },
    "Exact metadata URL changed; prepare it again", "tampered URL", { httpx: { "http://127.0.0.1/private": { json: {} } } });
  const requery = fresh(state);
  requery.lookups[0].query = "free text";
  await run.fails("reference_lookup_fetch", { document: doc, state: requery, lookup_id: "lookup-1", url: L(1).url, approval: "approved" },
    "Exact metadata URL changed; prepare it again", "tampered query", { httpx: answers });
  await run.fails("reference_lookup_fetch", { document: moved, state, lookup_id: "lookup-1", url: L(1).url, approval: "approved" }, "Reference workspace or manuscript changed", "moved", { httpx: answers });
  assert.equal(requests.length, before);

  // One GET of exactly the approved URL, with no redirects.
  state = await run.ok("reference_lookup_fetch", { document: doc, state, lookup_id: "lookup-1", url: L(1).url, approval: "approved" }, "fetch complete", { httpx: answers });
  assert.equal(requests.length, before + 1);
  assert.equal(requests[before][0], L(1).url);
  assert.equal(requests[before][1].redirect, "manual");
  assert.ok(requests[before][1].signal instanceof AbortSignal);
  assert.equal(L(1).status, "complete");
  assert.ok(L(1).candidates[0].doiMatch);
  // Fetching again is allowed and replaces the record; no approval text is needed.
  const again = await review.referenceLookupFetch(doc, state, "lookup-1", L(1).url, null, stubFetch(answers));
  assert.equal(again.lookups[0].status, "complete");
  assert.equal(again.lookups[0].approval, null);
  assert.equal(requests.length, before + 2);
  // Failures are recorded, never support or absence.
  const failures: [number, Answer][] = [
    [2, { raise: "Synthetic timeout" }],
    [3, { status: 404, json: { message: "not found" } }],
    [4, { status: 302, headers: { Location: "https://elsewhere.example/x" }, json: {} }],
    [5, { status: 307, json: {} }],
    [6, { status: 503, body: "busy" }],
    [7, { json: { message: { items: null } } }],
    [8, { json: [1, 2] }],
    [9, { status: 201, json: { message: { items: [{ DOI: "10.1234/TEST-ONE", title: ["Road markings"], author: [{ family: "Smith" }], published: { "date-parts": [[2020]] } }] } } }],
  ];
  for (const [n, answer] of failures) {
    state = await run.ok("reference_lookup_fetch", { document: doc, state, lookup_id: `lookup-${n}`, url: L(n).url, approval: "approved" }, `fetch ${n}`, { httpx: { [L(n).url]: answer } });
  }
  assert.deepEqual([2, 3, 4, 5, 6, 7, 8, 9].map(n => L(n).status), ["failed", "failed", "failed", "failed", "failed", "failed", "failed", "complete"]);
  // A body that is not JSON fails too; the decoder's message is the engine's (not compared).
  const notJson = await review.referenceLookupFetch(doc, fresh(tampered), "lookup-2", tampered.lookups[1].url, "approved", stubFetch({ [tampered.lookups[1].url]: { body: "<html>" } }));
  assert.equal(notJson.lookups[1].status, "failed");
  assert.ok(notJson.lookups[1].error.length > 0);

  // Results the host passes back itself.
  let other = await run.ok("reference_start", { document: doc });
  other = await run.ok("reference_lookup_prepare", { document: doc, state: other, reference_id: "ref-0001", provider: "crossref" });
  other = await run.ok("reference_lookup_prepare", { document: doc, state: other, reference_id: "ref-0002", provider: "openalex" });
  const [c1, o1] = other.lookups;
  const results: [Obj, unknown, unknown, string][] = [
    [c1, crossrefPayload("10.1234/test-one"), null, "crossref DOI"],
    [c1, crossrefPayload("https://doi.org/10.1234/TEST-ONE", null, { message: { title: ["Different work"], published: { "date-parts": [[1999]] }, author: [{ family: "Other" }] } }), null, "same DOI, other work"],
    [c1, { message: { items: [{ DOI: "10.9/x", title: ["Road markings"], published: "2020-05" }, "skip", { title: ["Navigation"], author: [{ given: "K" }, {}], published: { "date-parts": [["2021"]] } }, { DOI: "4th" }] } }, null, "crossref items"],
    [c1, { message: { items: [] } }, null, "no match"],
    [c1, {}, null, "empty payload"],
    [c1, null, null, "no payload"],
    [c1, null, "Synthetic error", "error"],
    [c1, { message: { items: [] } }, "", "empty error"],
    [c1, crossrefPayload("10.1/x", null, { badAuthor: true }), null, "author with a number"],
    [c1, { message: { items: [{ published: { "date-parts": [] } }] } }, null, "empty date-parts"],
    [c1, { message: { items: [{ published: { "date-parts": null } }] } }, null, "null date-parts"],
    [c1, { message: { items: [{ published: { other: 1 } }] } }, null, "no date-parts"],
    [c1, { message: { items: [{ published: 20201, title: [5] }] } }, null, "numeric title"],
    [c1, { message: { items: [{ author: null }] } }, null, "null authors"],
    [o1, { results: [{ doi: "https://doi.org/10.1234/test-two", display_name: "Navigation", publication_date: "2021-02-03",
      authorships: [{ author: { display_name: "K Jones" } }, { author: {} }, "x"], abstract_inverted_index: { Signs: [1], Some: [0] },
      primary_location: { source: { display_name: "Test Journal" } } }, { display_name: "Unrelated", publication_date: 1999, authorships: [{ author: { display_name: "" } }] }] }, null, "openalex"],
    [o1, { results: [{ authorships: [{ author: null }] }] }, null, "openalex null author"],
    [o1, { results: [{ authorships: [{ author: { display_name: 5 } }] }] }, null, "openalex numeric name"],
    [o1, { results: null }, null, "openalex null results"],
  ];
  for (const [lookup, payload, error, label] of results) {
    await run.m("reference_lookup_result", { document: doc, state: other, lookup_id: lookup.id, url: lookup.url, approval: "approved", payload, ...(error === null ? {} : { error }) }, `result ${label}`);
  }
  // The keyword defaults: payload and error absent.
  await run.ok("reference_lookup_result", { document: doc, state: other, lookup_id: c1.id, url: c1.url, approval: "approved" }, "result defaults");

  // Choosing an identity.
  const chosen = await run.ok("reference_lookup_result", { document: doc, state: other, lookup_id: c1.id, url: c1.url, approval: "approved", payload: crossrefPayload("10.1234/test-one") }, "result to choose");
  const failed = await run.ok("reference_lookup_result", { document: doc, state: other, lookup_id: c1.id, url: c1.url, approval: "approved", error: "x" }, "failed to choose");
  const key = chosen.lookups[0].candidates[0].key;
  for (const [s, kw, error] of [[chosen, { reference_id: "ref-0002", lookup_id: c1.id, candidate_key: key, reason: "r" }, "Metadata candidate belongs to another reference"],
    [failed, { reference_id: "ref-0001", lookup_id: c1.id, candidate_key: key, reason: "r" }, "Metadata candidate belongs to another reference"],
    [other, { reference_id: "ref-0001", lookup_id: c1.id, candidate_key: key, reason: "r" }, "Metadata candidate belongs to another reference"],
    [chosen, { reference_id: "ref-0001", lookup_id: "lookup-9", candidate_key: key, reason: "r" }, "Unknown metadata request"],
    [chosen, { reference_id: "ref-0001", lookup_id: c1.id, candidate_key: "nope", reason: "r" }, "Choose an existing candidate with an explicit identity explanation"],
    [chosen, { reference_id: "ref-0001", lookup_id: c1.id, candidate_key: key, reason: " " }, "Choose an existing candidate with an explicit identity explanation"],
    [chosen, { reference_id: "ref-0001", lookup_id: c1.id, candidate_key: key, reason: 5 }, "Choose an existing candidate with an explicit identity explanation"],
    [chosen, { reference_id: "ref-0001", lookup_id: c1.id, candidate_key: key, reason: "😀".repeat(4001) }, "Choose an existing candidate with an explicit identity explanation"]] as const) {
    await run.fails("reference_choose_identity", { document: doc, state: s, ...kw }, error);
  }
  await run.ok("reference_choose_identity", { document: doc, state: chosen, reference_id: "ref-0001", lookup_id: c1.id, candidate_key: key, reason: "😀".repeat(4000) }, "choose at the limit");
  run.check();
});

test("abstract comparisons: the task, its source tools and the assessment, each refusal, and adoption", async () => {
  const run = new Run();
  let state = await linked(run, true);
  state = await identity(run, state, "ref-0001", crossrefPayload("10.1234/test-one"));
  const t = await run.ok("reference_task", { document: doc, state, mode: "reference_abstract", link_id: "l1", reason: "중심 인용" });
  await run.ok("reference_task", { document: doc, state, mode: "reference_abstract", link_id: "l1", language: "en" }, "task en");
  let artifact = t.artifact;
  const source = artifact.sources[0];
  assert.equal(source.blocks[0].text, "Signs helped navigation in one setting.");
  const tool = (name: string, params: unknown, label = name, s = state, a = artifact) => run.m("reference_tool", { document: doc, state: s, artifact: a, name, params }, label);
  await tool("save_reference_assessment", assessment("ref-0001", source), "save before reading");
  for (const [params, label] of [[{ sourceId: source.id, after: 0 }, "outline"], [{ sourceId: source.id, after: 90 }, "outline past the end"], [{ sourceId: source.id, after: -1 }, "outline -1"],
    [{ sourceId: source.id, after: true }, "outline True"], [{ sourceId: source.id, after: "0" }, "outline str"], [{ sourceId: "outside", after: 0 }, "outline outside"],
    [{ sourceId: source.id }, "outline missing after"], [{ sourceId: source.id, after: 0, extra: 1 }, "outline extra"], [["sourceId", "after"], "outline list"], [null, "outline None"]] as const) {
    await tool("reference_outline", params, label);
  }
  for (const query of ["SIGNS", "없는 문자열", "ſigns"]) await tool("search_reference", { sourceId: source.id, query }, `search ${query}`);
  for (const ids of [[], ["abstract", "abstract"], ["nope"], ["a", "b", "c", "d", "e"]]) await tool("read_reference", { sourceId: source.id, ids }, `read ${ids}`);
  await tool("lookup_fetch", {}, "unknown tool");
  await tool("propose_reference_link", link(), "index tool in an abstract task");
  const read = await tool("read_reference", { sourceId: source.id, ids: ["abstract"] }, "read");
  artifact = read.value.artifact;
  const both = (over: Obj = {}) => {
    const p = assessment("ref-0001", source);
    p.coverage.push({ referenceId: "ref-0002", verdict: "unresolved", reason: "초록과 원문이 없어 미검증", evidence: [], ...over });
    return p;
  };
  await tool("save_reference_assessment", assessment("ref-0001", source), "one reference of two");
  await tool("save_reference_assessment", both({ verdict: "supported" }), "verdict without evidence");
  await tool("save_reference_assessment", both({ verdict: "supported", evidence: assessment("ref-0001", source).coverage[0].evidence }), "evidence of another reference");
  await tool("save_reference_assessment", { ...both(), coverage: both().coverage.map((r: Obj, i: number) => i ? r : { ...r, evidence: [{ ...r.evidence[0], quote: "Not in the source" }] }) }, "forged quote");
  await tool("save_reference_assessment", { ...both(), verdict: "supported", coverage: both().coverage.map((r: Obj) => ({ ...r, verdict: "unresolved", evidence: [] })) }, "overall without evidence");
  await tool("save_reference_assessment", { ...both(), coverage: [...both().coverage, both().coverage[1]] }, "a reference twice");
  const saved = await tool("save_reference_assessment", both(), "save");
  assert.equal(saved.value.done, true);
  await tool("read_reference", { sourceId: source.id, ids: ["abstract"] }, "after finishing", saved.value.state, saved.value.artifact);
  await tool("read_reference", { sourceId: source.id, ids: ["abstract"] }, "artifact of another document", state, { ...artifact, sourceHash: "x" });
  state = saved.value.state;
  for (const [kw, error] of [[{ assessment_id: "assessment-9", status: "adopt", reason: "r" }, "Choose an existing reference assessment and reviewer decision"],
    [{ assessment_id: "assessment-1", status: "keep", reason: "r" }, "Choose an existing reference assessment and reviewer decision"],
    [{ assessment_id: "assessment-1", status: "adopt", reason: 5 }, "Choose an existing reference assessment and reviewer decision"],
    [{ assessment_id: "assessment-1", status: "adopt", reason: " " }, "Reviewer reason required"],
    [{ assessment_id: "assessment-1", status: "adopt", reason: "가".repeat(20001) }, "Reviewer reason required"]] as const) {
    await run.fails("reference_decide", { document: doc, state, ...kw }, error);
  }
  const adopted = await run.ok("reference_decide", { document: doc, state, assessment_id: "assessment-1", status: "adopt", reason: "읽은 범위에서 채택" });
  await run.ok("reference_decide", { document: doc, state: adopted, assessment_id: "assessment-1", status: "reject", reason: "다시 보니 기각" });
  // New content for the other reference, a changed abstract, a changed link: adoption is refused.
  const joint = await identity(run, state, "ref-0002", { message: { DOI: "10.1234/test-two", title: ["Navigation"], abstract: "<p>Other abstract.</p>" } });
  await run.fails("reference_decide", { document: doc, state: joint, assessment_id: "assessment-1", status: "adopt", reason: "이전 결과" }, "Reference inputs changed; assess current sources before adoption");
  const changed = await identity(run, state, "ref-0001", crossrefPayload("10.1234/test-one", "Changed abstract."));
  await run.fails("reference_decide", { document: doc, state: changed, assessment_id: "assessment-1", status: "adopt", reason: "old" }, "Reference inputs changed; assess current sources before adoption");
  const relinked = await run.ok("reference_link", { document: doc, state, params: link({ referenceIds: ["ref-0001", "ref-0002"], reason: "바뀐 연결" }) });
  await run.fails("reference_decide", { document: doc, state: relinked, assessment_id: "assessment-1", status: "adopt", reason: "old" }, "Reference inputs changed; assess current sources before adoption");
  await run.ok("reference_decide", { document: doc, state: relinked, assessment_id: "assessment-1", status: "reject", reason: "outdated" }, "reject outdated");
  // Every verdict stays the model's judgment.
  for (const verdict of ["supported", "partial", "contradicted", "unresolved"]) {
    const one = await linked(run);
    const withId = await identity(run, one, "ref-0001", crossrefPayload("10.1234/test-one"));
    const task = await run.ok("reference_task", { document: doc, state: withId, mode: "reference_abstract", link_id: "l1" }, `task ${verdict}`);
    const r = await run.ok("reference_tool", { document: doc, state: withId, artifact: task.artifact, name: "read_reference", params: { sourceId: task.artifact.sources[0].id, ids: ["abstract"] } }, `read ${verdict}`);
    await run.ok("reference_tool", { document: doc, state: withId, artifact: r.artifact, name: "save_reference_assessment", params: assessment("ref-0001", task.artifact.sources[0], verdict) }, `save ${verdict}`);
  }
  run.check();
});

test("PDFs: requests, attachment (the parse stubbed on both sides), confirmation and the PDF comparison", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crp-reference-pdf-"));
  try {
    const file = (name: string, body: string | Buffer) => { const p = path.join(dir, name); fs.writeFileSync(p, body); return p; };
    const pdf = file("source.pdf", "\n \t%PDF-1.4\nsynthetic"), replacement = file("replacement.PDF", "%PDF-1.7"), scan = file("scan.pdf", "%PDF-1.4");
    const big = file("huge.pdf", "%PDF-1.4"), notPdf = file("invalid.pdf", "Not a PDF"), wrong = file("source.txt", "%PDF-1.4"), dotted = file(".pdf", "%PDF-1.4");
    const large = path.join(dir, "large.pdf");
    fs.writeFileSync(large, "%PDF-1.4");
    fs.truncateSync(large, 50 * 1024 * 1024 + 1);
    const parse = (p: string, texts: string[], warnings: string[] = []) => ({ source_id: "manuscript", path: p, sha256: path.basename(p).padEnd(64, "0").slice(0, 64), format: "pdf", page_count: 1, warnings,
      segments: texts.map((t, i) => ({ segment_id: `seg-${String(i + 1).padStart(5, "0")}`, locator: `page:1/block:${i + 1}`, kind: "paragraph", text: t })) });
    const opened = { [pdf]: parse(pdf, ["Road markings. Signs helped navigation in one setting.", "😀 둘째 블록"]), [replacement]: parse(replacement, ["A different paper."]),
      [scan]: parse(scan, [], ["page 1 has no text"]), [big]: parse(big, ["a".repeat(4_000_000), "b".repeat(4_000_001)]) };
    const run = new Run();
    let state = await linked(run);
    state = await identity(run, state, "ref-0001", crossrefPayload("10.1234/test-one"));
    for (const [kw, error] of [[{ reference_id: "ref-0009", reason: "r" }, "Unknown reference"], [{ reference_id: "ref-0001", reason: "" }, "PDF request reason required"],
      [{ reference_id: "ref-0001", reason: null }, "PDF request reason required"], [{ reference_id: "ref-0001", reason: "가".repeat(4001) }, "PDF request reason required"]] as const) {
      await run.fails("reference_request_pdf", { document: doc, state, ...kw }, error);
    }
    state = await run.ok("reference_request_pdf", { document: doc, state, reference_id: "ref-0001", reason: "중심 인용을 확인한다." });
    const { pdfRequests: _requests, ...withoutRequests } = state;
    await run.ok("reference_request_pdf", { document: doc, state: withoutRequests, reference_id: "ref-0001", reason: "없던 목록" }, "request without a list");
    await run.fails("reference_request_pdf", { document: doc, state: { ...state, pdfRequests: null }, reference_id: "ref-0001", reason: "r" }, null, "request on None");
    const attach = (p: unknown, label: string, s = state, rid = "ref-0001") => run.m("reference_attach_pdf", { document: doc, state: s, reference_id: rid, path: p }, label,
      { opened: typeof p === "string" && Object.hasOwn(opened, p) ? { [p]: opened[p] } : {} });
    for (const [p, label] of [[notPdf, "not a PDF"], [wrong, "not .pdf"], [dotted, "a dotfile"], [large, "too large"], [path.join(dir, "missing.pdf"), "missing"], [dir, "a folder"], [big, "too much text"], [5, "not a path"]] as const) {
      await attach(p, label);
    }
    await attach(pdf, "unknown reference", state, "ref-0009");
    state = (await attach(pdf, "attach")).value;
    await run.fails("reference_task", { document: doc, state, mode: "reference_pdf", link_id: "l1" }, "No confirmed source content is available for this comparison", "unconfirmed PDF");
    for (const [kw, error] of [[{ pdf_id: "pdf-9", reason: "r" }, "Confirm this PDF's bibliographic identity with an explicit reason"],
      [{ pdf_id: "pdf-1", reason: "" }, "Confirm this PDF's bibliographic identity with an explicit reason"],
      [{ pdf_id: "pdf-1", reason: "가".repeat(4001) }, "Confirm this PDF's bibliographic identity with an explicit reason"]] as const) {
      await run.fails("reference_confirm_pdf", { document: doc, state, ...kw }, error);
    }
    state = await run.ok("reference_confirm_pdf", { document: doc, state, pdf_id: "pdf-1", reason: "제목과 저자를 대조했다." });
    const t = await run.ok("reference_task", { document: doc, state, mode: "reference_pdf", link_id: "l1", reason: "PDF" });
    assert.ok(t.artifact.sources[0].blocks[0].locator.startsWith("page:1/"));
    const source = t.artifact.sources[0];
    const r = await run.ok("reference_tool", { document: doc, state, artifact: t.artifact, name: "read_reference", params: { sourceId: "pdf-1", ids: ["seg-00002", "seg-00001"] } }, "read both");
    await run.ok("reference_tool", { document: doc, state, artifact: r.artifact, name: "search_reference", params: { sourceId: "pdf-1", query: "블록" } }, "search");
    const saved = await run.ok("reference_tool", { document: doc, state, artifact: r.artifact, name: "save_reference_assessment", params: assessment("ref-0001", source, "supported", "Signs helped navigation") });
    state = saved.state;
    // A replacement waits for its own confirmation; the old one cannot be confirmed past it.
    state = (await attach(replacement, "attach a replacement")).value;
    await run.fails("reference_confirm_pdf", { document: doc, state, pdf_id: "pdf-1", reason: "old" }, "A newer PDF is waiting; inspect it first");
    await run.fails("reference_task", { document: doc, state, mode: "reference_pdf", link_id: "l1" }, "No confirmed source content is available for this comparison", "replacement unconfirmed");
    await run.fails("reference_decide", { document: doc, state, assessment_id: "assessment-1", status: "adopt", reason: "outdated source" }, "Reference inputs changed; assess current sources before adoption");
    await run.ok("reference_decide", { document: doc, state, assessment_id: "assessment-1", status: "reject", reason: "outdated" });
    // An empty scan is never no support; a PDF confirmed without a chosen identity carries None.
    let bare = await linked(run);
    bare = (await attach(scan, "attach a scan", bare)).value;
    bare = await run.ok("reference_confirm_pdf", { document: doc, state: bare, pdf_id: "pdf-1", reason: "표지 확인" }, "confirm without identity");
    await run.fails("reference_task", { document: doc, state: bare, mode: "reference_pdf", link_id: "l1" }, "No confirmed source content is available for this comparison", "empty scan");
    // Choosing an identity after confirming invalidates the confirmation.
    let later = await linked(run);
    later = (await attach(pdf, "attach before identity", later)).value;
    later = await run.ok("reference_confirm_pdf", { document: doc, state: later, pdf_id: "pdf-1", reason: "먼저 확인" }, "confirm before identity");
    await run.ok("reference_task", { document: doc, state: later, mode: "reference_pdf", link_id: "l1" }, "task without identity");
    later = await identity(run, later, "ref-0001", crossrefPayload("10.1234/test-one"));
    await run.fails("reference_task", { document: doc, state: later, mode: "reference_pdf", link_id: "l1" }, "No confirmed source content is available for this comparison", "identity after confirmation");
    run.check();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the index task: contracts in both languages, reading, proposals and finishing", async () => {
  const run = new Run();
  const state0 = await linked(run);
  const t = await run.ok("reference_task", { document: doc, state: state0, mode: "reference_index" });
  await run.ok("reference_task", { document: doc, state: state0, mode: "reference_index", language: "en" }, "index en");
  let { artifact } = t;
  let state = state0;
  const tool = async (name: string, params: unknown, label = name) => {
    const got = await run.m("reference_tool", { document: doc, state, artifact, name, params }, label);
    if (got.value) { state = got.value.state; artifact = got.value.artifact; }
    return got;
  };
  await tool("reference_outline", { sourceId: "manuscript", after: 0 }, "outline");
  await tool("reference_outline", { sourceId: "manuscript", after: 4 }, "outline after 4");
  await tool("search_reference", { sourceId: "manuscript", query: "없는 문자열" }, "search none");
  await tool("search_reference", { sourceId: "manuscript", query: "ÉMILE" }, "search folded");
  await tool("propose_reference_link", link({ id: "m1" }), "propose before reading");
  await tool("read_reference", { sourceId: "manuscript", ids: ["10", "s1"] }, "read");
  await tool("read_reference", { sourceId: "manuscript", ids: ["s1"] }, "read again");
  await tool("propose_reference_link", link(), "overwrite a link");
  await tool("propose_reference_link", link({ id: "m1", claim: claim("10", "두 번째 인용 문장"), referenceIds: ["ref-0002"] }), "propose");
  await tool("propose_reference_link", link({ id: "m2", claim: claim("s3", "Smith") }), "unread block");
  await tool("save_reference_assessment", assessment("ref-0001", { id: "manuscript", blocks: [{ id: "s1", text: TEXTS[1] }] }), "assessment in an index task");
  await tool("finish_reference_task", { summary: "두 문장을 연결했다.", limits: "본문 일부" }, "finish");
  await tool("read_reference", { sourceId: "manuscript", ids: ["s1"] }, "after finish");
  // Python's contract and source registry, as reference_agent uses them.
  const call = (fn: string, kw: Obj, f: () => unknown, label = fn) => run.call("reference_review", fn, kw, f, label);
  for (const mode of ["reference_index", "reference_abstract", "reference_pdf"]) {
    for (const language of ["ko", "en"]) await call("reference_contract", { mode, language }, () => review.referenceContract(mode, language), `contract ${mode} ${language}`);
  }
  await call("reference_contract", { mode: "reference_index", language: "de" }, () => review.referenceContract("reference_index", "de"), "contract de");
  const tools = review.referenceContract("reference_abstract").tools;
  const withComponents = fresh(tools);
  withComponents[3].parameters.properties.components = { items: { properties: { verdict: {}, evidence: { maxItems: 8 } } } };
  const sources = [{ id: "a", kind: "abstract", referenceId: "ref-0001", warnings: [], blocks: [{ id: "x", text: "t" }], identityStatus: "confirmed" }, { id: "b", blocks: "abc", version: 2 }];
  for (const [label, s, tl] of [["sources", sources, tools], ["none", [], tools], ["none with components", [], withComponents], ["duplicate", [sources[0], sources[0]], tools],
    ["bad id", [{ id: "", blocks: [] }], tools], ["unhashable id", [{ id: ["x"], blocks: [] }], tools], ["no blocks", [{ id: "a" }], tools]] as const) {
    await call("reference_source_contract", { sources: s, tools: tl }, () => review.referenceSourceContract(fresh(s), fresh(tl)), `source contract ${label}`);
  }
  // The private helpers later modules import.
  for (const value of [{ b: 1, a: "가" }, ["x", 1, null], "😀"]) await call("_hash", { value }, () => review.hash(value), `hash ${dumps(value)}`);
  await call("_entry", { state: state0, rid: "ref-0002" }, () => review.entryOf(state0, "ref-0002"));
  await call("_entry", { state: state0, rid: "ref-0003" }, () => review.entryOf(state0, "ref-0003"), "_entry unknown");
  for (const item of [claim(), claim("10", "😀 Émile"), claim("s1", "x"), claim("nope", "x"), claim("s1", "")]) {
    await call("_quote", { document: doc, item }, () => { review.quoteCheck(doc, item); return null; }, `_quote ${item.blockId} ${item.quote.slice(0, 5)}`);
  }
  run.check();
});

test("evidence selections and source navigation match Python", async () => {
  const run = new Run();
  const call = (module: string, fn: string, kw: Obj, f: () => unknown, label = fn) => run.call(module, fn, kw, f, label);
  const TABLE = "Group | Estimate\r\nNever | 1.00 (ref)\r\nFormer | 1.19\r\nCurrent | 0.89\r\n";
  const blocks = [{ id: "table1", locator: "Table 1", text: TABLE }, { id: "p1", locator: "paragraph 1", text: "원문 ’ 비교는 인과를 입증하지 않는다." },
    { id: "u1", text: "한글 😀 ’\r\n다음\n끝 마침\x1c\x85\v\f last" }, { id: "blank", text: " \n\t" }, { id: "long", text: "행\n".repeat(1000) }, { id: "one", text: "single line\n" }];
  const artifact = { jobId: "j1", linkId: "l1", sourceHash: "h", read: [["s1", "table1"], ["s1", "u1"], ["s2", "table1"], ["s1", "long"]],
    sources: [{ id: "s1", referenceId: "ref-0001", blocks }, { id: "s2", referenceId: "ref-0002", blocks: [blocks[0]] }, { id: "s3", referenceId: "ref-0001", blocks: [blocks[1]] }] };
  const s1 = artifact.sources[0];
  for (const block of blocks) {
    await call("reference_selections", "options", { artifact, source: s1, block }, () => selections.options(artifact, s1, block), `options ${block.id}`);
    await call("reference_selections", "read_block", { artifact, source: s1, block }, () => selections.readBlock(artifact, s1, block), `read_block ${block.id}`);
  }
  await call("reference_selections", "options", { artifact: { linkId: "l" }, source: s1, block: blocks[3] }, () => selections.options({ linkId: "l" }, s1, blocks[3]), "options blank without a job");
  await call("reference_selections", "options", { artifact: { linkId: "l" }, source: s1, block: blocks[1] }, () => selections.options({ linkId: "l" }, s1, blocks[1]), "options without a job");
  await call("reference_selections", "options", { artifact, source: { id: "s9" }, block: blocks[1] }, () => selections.options(artifact, { id: "s9" }, blocks[1]), "options without a reference");
  const ids = (block: Obj, source: Obj = s1) => selections.options(artifact, source, block)[0].map(u => ({ selectionId: u.selectionId }));
  const table = ids(blocks[0]), unicode = ids(blocks[2]), other = ids(blocks[0], artifact.sources[1]);
  const evidence: [string, unknown, Obj[]][] = [["lines", "ref-0001", [table[2], table[4]]], ["whole and unicode", "ref-0001", [unicode[0], unicode[3], table[0]]],
    ["duplicate", "ref-0001", [table[1], table[1]]], ["unknown", "ref-0001", [{ selectionId: "sel-nope" }]], ["another reference", "ref-0002", [table[1]]],
    ["other source's table", "ref-0002", [other[1]]], ["unread", "ref-0001", ids(blocks[1])], ["long", "ref-0001", ids(blocks[4]).slice(250)], ["none", "ref-0001", []]];
  for (const [label, rid, ev] of evidence) await call("reference_selections", "resolve", { artifact, reference_id: rid, evidence: ev }, () => selections.resolve(artifact, rid, fresh(ev)), `resolve ${label}`);
  for (const [label, sid] of [["table", table[1].selectionId], ["other", other[1].selectionId], ["unread", ids(blocks[1])[0].selectionId], ["nothing", "sel-x"]] as const) {
    await call("reference_selections", "resolve_bound", { artifact, selection_id: sid }, () => selections.resolveBound(artifact, sid), `resolve_bound ${label}`);
  }
  // The same block read under two references binds to neither.
  const shared = { ...artifact, sources: [{ id: "s1", referenceId: "ref-0001", blocks: [blocks[0]] }, { id: "s1", referenceId: "ref-0001", blocks: [blocks[0]] }] };
  await call("reference_selections", "resolve_bound", { artifact: shared, selection_id: table[1].selectionId }, () => selections.resolveBound(shared, table[1].selectionId), "resolve_bound twice");

  await call("reference_navigation", "tools", {}, () => navigation.tools());
  const rows = [...Array.from({ length: 80 }, (_, i) => ({ id: `row${i}`, kind: "table_row", locator: `Appendix/${i}`, text: "Smoking in inherited table context " + "😀".repeat(i % 3 ? 0 : 300) })),
    { id: "main-table", kind: "table", locator: "Table 2", text: "Table 2\nSmoking | Never | 1.00 ref\nCurrent | 0.89" }, { id: "t2", kind: "table", text: "Ünïcode TABLE" }];
  const source = { id: "src", blocks: rows };
  for (const [name, params, label] of [["reference_tables", { after: 0 }, "tables"], ["reference_tables", { after: 1 }, "tables after 1"], ["search_reference_page", { query: "SMOKING", after: 0 }, "search"],
    ["search_reference_page", { query: "smoking", after: 30 }, "search page 2"], ["search_reference_page", { query: "smoking", after: 60 }, "search page 3"],
    ["search_reference_page", { query: "ünïcode", after: 0 }, "search folded"], ["search_reference_page", { query: "smoking", after: -1 }, "search -1"],
    ["reference_tables", { after: true }, "tables True"], ["reference_tables", { after: "1" }, "tables str"], ["reference_tables", {}, "tables without after"],
    ["search_reference_page", { after: 0 }, "search without query"]] as const) {
    await call("reference_navigation", "navigate", { source, name, params }, () => navigation.navigate(fresh(source), name, fresh(params)), `navigate ${label}`);
  }
  await call("reference_navigation", "navigate", { source: { id: "e", blocks: [] }, name: "search_reference_page", params: { query: "x", after: 0 } },
    () => navigation.navigate({ id: "e", blocks: [] }, "search_reference_page", { query: "x", after: 0 }), "navigate empty");

  run.check();
  // The packaged skill text is this repository's own now; it is read from the file as shipped.
  for (const [language, file] of [["ko", "SKILL.md"], ["en", "SKILL.en.md"], ["fr", "SKILL.md"], [undefined, "SKILL.md"]] as const) {
    const skill = referenceSkill(language as any), bytes = fs.readFileSync(path.join(repo, "src/core/resources/skills/reference-review", file));
    assert.equal(skill.content, bytes.toString("utf8"));
    assert.equal(skill.sha256, createHash("sha256").update(bytes).digest("hex"));
    assert.equal(skill.filePath, `/articlereviewer/skills/reference-review/${file}`);
  }
});

test("the methods table names Python's sidecar methods and their parameters, in order", () => {
  const script = "import inspect, json\nfrom crp_core import reference_review as r\nfrom crp_core.sidecar import PIPELINE\n"
    + "print(json.dumps({n: list(inspect.signature(f).parameters) for n, f in PIPELINE.items() if getattr(f, '__module__', '') == r.__name__}))";
  const signatures = JSON.parse(python(["-c", script]));
  assert.deepEqual(Object.fromEntries(Object.entries(review.methods).map(([n, m]) => [n, m.params])), signatures);
});

after(() => { if (compared) assert.ok(compared > 250, `only ${compared} compared calls`); });

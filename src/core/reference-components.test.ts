/**
 * Stage 6b against the Python core: reference_components' frozen claim dimensions and component
 * accounting, here and in crp_core. The pytest cases run through reference_agent (not yet
 * ported); here the same plans and submissions go to the module's functions directly, with
 * artifacts built as reference_agent builds them.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { oracleRaw, python } from "./oracle.ts";
import { CorrectableToolInput, ReviewError } from "./errors.ts";
import { dumps } from "./compat/json.ts";
import { cpSlice } from "./compat/text.ts";
import * as c from "./reference-components.ts";
import * as selections from "./reference-selections.ts";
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

/** Each function under its Python name, with Python's parameter names. */
const FN: Record<string, (kw: Obj) => unknown> = {
  claim_selections: kw => c.claimSelections(kw.document, kw.job, kw.link),
  selection_schema: kw => c.selectionSchema(kw.options),
  resolve_plan: kw => c.resolvePlan(kw.document, kw.job, kw.link, kw.params),
  check_plan: kw => c.checkPlan(kw.params),
  assessment_schema: () => c.assessmentSchema(),
  freeze: kw => c.freeze(kw.document, kw.job, kw.link, kw.params),
  aggregate: kw => c.aggregate(kw.verdicts),
  derive: kw => c.derive(kw.artifact, kw.link, kw.params),
};

let compared = 0;
/** Each call runs here at once; check() sends all of them to Python in one batch. */
class Run {
  private steps: { fn: string; kw: Obj; got: Got; label: string }[] = [];
  call(fn: string, kw: Obj, label = fn): Got {
    const got = mine(() => FN[fn](fresh(kw)));
    this.steps.push({ fn, kw: fresh(kw), got, label: `${this.steps.length} ${label}` });
    return got;
  }
  ok(fn: string, kw: Obj, label = fn): any {
    const got = this.call(fn, kw, label);
    assert.ok("json" in got, `${label}: ${got.error ?? got.type}`);
    return got.value;
  }
  fails(fn: string, kw: Obj, error: string | null, label = `${fn} ${error}`, type = "ReviewError"): Got {
    const got = this.call(fn, kw, label);
    assert.ok(!("json" in got), `${label} should fail`);
    if (error !== null) assert.deepEqual([got.type, got.error], [type, error], label);
    else assert.equal(got.type, "other", label);
    return got;
  }
  check(): void {
    const want = oracleRaw(this.steps.map(s => ({ op: "core", module: "reference_components", function: s.fn, args: [], kwargs: s.kw }))).map(theirs);
    this.steps.forEach((s, i) => {
      const { value: _value, ...got } = s.got;
      assert.deepEqual(got, want[i], s.label);
    });
    compared += this.steps.length;
  }
}

// test_reference_components' claim, quotes and table.
const CLAIM = "성인에서 현재군은 비노출군 대비 완전 조정 모형의 HR 0.89였다. 이는 연관이며 인과 입증은 아니다 [1].";
const QUOTES: Obj = {
  assertion: "현재군은 비노출군 대비 완전 조정 모형의 HR 0.89였다",
  quantity: "HR 0.89",
  comparator: "비노출군 대비",
  population_context: "성인에서",
  method_conditions: "완전 조정 모형",
  certainty: "연관이며 인과 입증은 아니다",
};
const TABLE = "Group | Demographic | Fully adjusted\nNever | 1.00 (ref) | 1.00 (ref)\nFormer | 1.43 | 1.19\nCurrent | 1.14 | 0.89";
const BLOCKS = [
  { id: "table1", locator: "Table 1", text: TABLE },
  { id: "p1", locator: "p1", text: "Adults were included. The fully adjusted HR cannot be interpreted causally." },
  { id: "p31", locator: "p31", text: "Smoking was grouped into current, former and never." },
];
const KINDS = Object.keys(c.DIMENSIONS);
const document = { sha256: "synthetic-components" };
const job = { id: "j1" };
const linkOf = (claim = CLAIM, referenceIds = ["ref-0001"]) => ({ id: "l1", claim: { blockId: "s1", quote: claim }, referenceIds, priority: "normal", reason: "합성 인용", version: 1 });

/** test_reference_agent.component_plan, with the quotes of test_reference_components.fixture. */
function plan(claim = CLAIM, quotes: Obj = QUOTES, statuses: Obj = {}): Obj {
  return { dimensions: KINDS.map(kind => {
    const quote = quotes[kind] ?? (kind === "assertion" ? claim : "");
    const status = statuses[kind] ?? (quote ? "present" : "not_stated");
    return { kind, status, quote: status === "not_stated" ? "" : quote, reason: "합성 고정 요소" };
  }) };
}
const changed = (from: string, to: string): [string, Obj] => [CLAIM.replace(from, to), Object.fromEntries(Object.entries(QUOTES).map(([k, q]) => [k, q.replace(from, to)]))];

/** An assess artifact as reference_agent freezes it: sources for the cited references, a read ledger. */
function artifactOf(componentPlan: Obj | null, sources: Obj[] = [{ id: "body-1", referenceId: "ref-0001", kind: "fulltext", blocks: BLOCKS }], read: [string, string][] = [["body-1", "table1"], ["body-1", "p1"]]): Obj {
  return { jobId: "j1", linkId: "l1", stage: "assess", sourceHash: "synthetic-source-hash", sources, read, componentPlan, done: false };
}
/** Issued selection ids of a block, with their exact quotes. */
function issued(artifact: Obj, sourceId: string, blockId: string): { selectionId: string; kind: string; quote: string }[] {
  const source = artifact.sources.find((s: Obj) => s.id === sourceId), block = source.blocks.find((b: Obj) => b.id === blockId);
  return selections.options(artifact, source, block)[0].map(u => ({ selectionId: u.selectionId, kind: u.kind, quote: cpSlice(block.text, u.start, u.end) }));
}
/** test_reference_components.submission: table lines and a paragraph per dimension. */
function submission(artifact: Obj, statuses: Obj = {}): Obj {
  const table = issued(artifact, "body-1", "table1");
  const never = table.find(u => u.kind === "line" && u.quote.startsWith("Never"))!.selectionId;
  const current = table.find(u => u.kind === "line" && u.quote.startsWith("Current"))!.selectionId;
  const paragraph = issued(artifact, "body-1", "p1")[0].selectionId;
  const chosen: Obj = { assertion: [never, current], quantity: [current], comparator: [never, current],
    population_context: [paragraph], method_conditions: [current], certainty: [paragraph], other: [paragraph] };
  const rows = artifact.componentPlan.dimensions.filter((d: Obj) => d.status !== "not_stated").map((d: Obj) => {
    const verdict = statuses[d.kind] ?? "supported";
    return { componentId: d.id, verdict, reason: "합성 대조의 요소별 판단",
      evidence: verdict === "unresolved" ? [] : chosen[d.kind].map((selectionId: string) => ({ selectionId })) };
  });
  return { reason: "각 요소의 근거와 미확인을 구분했다.", limits: "의미 지지와 구분 완전성은 모델 판단이다.", question: null, components: rows };
}

test("constants and schemas are Python's, byte for byte", () => {
  const script = "import json; from crp_core import reference_components as c; print(json.dumps([c.VERSION, c.CLAIM_SELECTIONS, c.DERIVATION, c.MAX_SELECTIONS, c.DIMENSIONS, c.PLAN_SCHEMA, c.COMPONENT_SCHEMA], ensure_ascii=False))";
  assert.equal(text([c.VERSION, c.CLAIM_SELECTIONS, c.DERIVATION, c.MAX_SELECTIONS, c.DIMENSIONS, c.PLAN_SCHEMA, c.COMPONENT_SCHEMA]), python(["-c", script]).trim());
  assert.equal(c.MAX_SELECTIONS, 8);
  const run = new Run();
  run.ok("assessment_schema", {});
  // A caller cannot change the module's schema through a returned copy.
  c.assessmentSchema().properties.components.items.properties.verdict.enum.push("x");
  assert.equal(c.COMPONENT_SCHEMA.items.properties.verdict.enum.length, 4);
  run.check();
});

test("claim selections are the whole claim and its physical lines, by code point", () => {
  const run = new Run();
  const claims = [
    CLAIM,
    "첫 줄 😀 결과.\r\n둘째 줄\x1d셋째 줄\u2028\n\n   \n넷째 e\u0301 하ᅡ\f다섯째\r마지막\n",
    "", "\n", "  ", "한 줄\n", "a\x85b\u2029c\vd\x1c\x1ee",
    Array.from({ length: 300 }, (_, i) => `line ${i}`).join("\n"),
  ];
  for (const [i, claim] of claims.entries()) {
    const rows = run.ok("claim_selections", { document, job, link: linkOf(claim) }, `claim ${i}`);
    for (const row of rows) assert.equal(cpSlice(claim, row.start, row.end), row.quote);
    run.ok("selection_schema", { options: rows }, `schema ${i}`);
  }
  run.ok("claim_selections", { document, job: { id: "another-job" }, link: linkOf() }, "another job's ids");
  run.ok("claim_selections", { document: { sha256: "other" }, job, link: { ...linkOf(), id: "10" } }, "another document and link");
  run.ok("selection_schema", { options: [] }, "no options");
  run.fails("claim_selections", { document, job, link: { id: "l1", claim: { quote: 5 } } }, null, "a non-string claim");
  run.fails("claim_selections", { document: {}, job, link: linkOf() }, null, "no document hash");
  run.fails("selection_schema", { options: [{}] }, null, "an option without an id");
  run.check();
});

test("plans resolve issued claim ids and refuse every other shape (test_claim_selection_rejection_is_atomic)", () => {
  const run = new Run();
  const link = linkOf();
  const options = c.claimSelections(document, job, link);
  const sid = options[0].selectionId;
  const selected = (over: (rows: Obj[]) => void = () => {}): Obj => {
    const rows = KINDS.map(kind => ({ kind, status: kind === "assertion" ? "present" : "not_stated", selectionId: kind === "assertion" ? sid : null, reason: "합성 선택" }));
    over(rows);
    return { dimensions: rows };
  };
  const kw = (params: unknown) => ({ document, job, link, params });
  const value = run.ok("resolve_plan", kw(selected()), "selected plan");
  assert.equal(value.dimensions[0].quote, CLAIM);
  run.ok("resolve_plan", kw(selected(rows => { rows[2].status = "uncertain"; rows[2].selectionId = sid; })), "an uncertain selection");
  run.ok("resolve_plan", kw(plan()), "a legacy quote plan is checked and returned");
  run.ok("resolve_plan", kw(selected(rows => { rows[0].kind = "quantity"; })), "duplicate kinds are freeze's to refuse");
  const SELECT = "Select claim evidence IDs without retyping or mixing quotes", ISSUED = "Claim evidence must be issued for this exact citation task";
  const refusals: [unknown, string | null, string][] = [
    [selected(rows => { rows[0].selectionId = "claim-sel-forged"; }), ISSUED, "forged"],
    [selected(rows => { rows[0].selectionId = c.claimSelections(document, { id: "another-job" }, link)[0].selectionId; }), ISSUED, "foreign task"],
    [selected(rows => { rows[0].selectionId = null; }), ISSUED, "null present"],
    [selected(rows => { rows[0].selectionId = 5; }), ISSUED, "numeric id"],
    [selected(rows => { rows[1].selectionId = sid; }), "A not_stated dimension needs selectionId=null", "absent id"],
    [selected(rows => { rows[0].quote = CLAIM; }), SELECT, "mixed"],
    [selected(rows => { delete rows[3].reason; }), SELECT, "missing reason"],
    [selected(rows => { rows.push("x" as any); }), SELECT, "a non-dict row"],
    [selected(rows => { rows[4] = { kind: rows[4].kind, status: "not_stated", quote: "", reason: "x" } as any; }), SELECT, "a quote row among selections"],
    [{ ...selected(), extra: 1 }, "Unexpected component plan fields", "extra plan field"],
    [selected(rows => { rows[0].status = "bogus"; }), "Unknown tool value", "unknown status, checked after"],
    [selected(rows => { rows[2].kind = "dosage"; }), "Unknown tool value", "unknown kind"],
    [selected(rows => { rows[0].reason = "  "; }), "Missing or oversized text", "blank reason"],
    [selected(rows => { rows.push({ ...rows[6] }); }), "Tool array too large", "eight rows"],
    [null, "Unexpected component plan fields", "no plan"],
    [[selected()], "Unexpected component plan fields", "a list"],
    [{ dimensions: "x" }, "Invalid claim dimension list", "a string list"],
  ];
  for (const [params, error, label] of refusals) run.fails("resolve_plan", kw(params), error, label);
  run.check();
});

test("check_plan refuses bad inventories before freeze (test_bad_inventory_is_atomic)", () => {
  const run = new Run();
  run.ok("check_plan", { params: plan() }, "valid");
  run.ok("check_plan", { params: { dimensions: [] } }, "empty");
  const FIELDS = "Invalid claim dimension fields or quote";
  const edit = (f: (rows: Obj[]) => void) => { const p = plan(); f(p.dimensions); return p; };
  const refusals: [unknown, string, string][] = [
    [edit(rows => { rows[0].quote = null; }), FIELDS, "quote type"],
    [edit(rows => { rows[0].inferred = true; }), FIELDS, "extra field"],
    [edit(rows => { rows[0].quote = "😀".repeat(12001); }), FIELDS, "quote over 12000 code points"],
    [edit(rows => { rows[1] = "row" as any; }), FIELDS, "non-dict row"],
    [edit(rows => { rows[1].kind = ""; }), "Missing or oversized text", "blank kind"],
    [edit(rows => { rows[1].status = "maybe"; }), "Unknown tool value", "unknown status"],
    [edit(rows => { rows[1].reason = "x".repeat(4001); }), "Missing or oversized text", "long reason"],
    [edit(rows => { rows.push(fresh(rows[0])); }), "Tool array too large", "eight rows"],
    [edit(rows => { rows.push(fresh(rows[0])); rows[7].quote = 1; }), FIELDS, "row fields before the length"],
    [{ dimensions: plan().dimensions, extra: 1 }, "Unexpected component plan fields", "extra key"],
    ["dimensions", "Unexpected component plan fields", "not a dict"],
  ];
  for (const [params, error, label] of refusals) run.fails("check_plan", { params }, error, label);
  run.ok("check_plan", { params: edit(rows => { rows[0].quote = "😀".repeat(12000); }) }, "quote of 12000 emoji");
  run.check();
});

test("freeze plans for every dimension kind and status, with every refusal", () => {
  const run = new Run();
  const link = linkOf();
  const kw = (params: Obj, l: Obj = link) => ({ document, job, link: l, params });
  const frozen = run.ok("freeze", kw(plan()), "the fixture plan");
  for (const row of frozen.dimensions) for (const span of row.spans) assert.equal(cpSlice(CLAIM, span.start, span.end), row.quote);
  assert.equal(frozen.semanticCompletenessVerified, false);
  // Every non-assertion kind in every status, in three rotations; the assertion must be present.
  for (let shift = 0; shift < 3; shift++) {
    const statuses = Object.fromEntries(KINDS.slice(1).map((kind, i) => [kind, ["present", "not_stated", "uncertain"][(i + shift) % 3]]));
    run.ok("freeze", kw(plan(CLAIM, { ...QUOTES, other: "[1]" }, statuses)), `rotation ${shift}`);
  }
  run.fails("freeze", kw(plan(CLAIM, QUOTES, { assertion: "uncertain" })), "Identify the citation's core assertion", "an uncertain assertion");
  // Submitted row order and key order are kept; ids depend on status and quote.
  const shuffled = plan();
  shuffled.dimensions = shuffled.dimensions.reverse().map(({ kind, status, quote, reason }: Obj) => ({ reason, quote, status, kind }));
  run.ok("freeze", kw(shuffled), "reversed rows and keys");
  // Repeated and overlapping text, after astral and combining characters.
  const repeated = "😀 e\u0301 HR 0.89 대 HR 0.89, aaa 하ᅡ aaa";
  run.ok("freeze", kw(plan(repeated, { assertion: repeated, quantity: "HR 0.89", comparator: "aa", certainty: "하ᅡ", other: "😀" }), linkOf(repeated)), "every occurrence by code point");
  const [claim2, quotes2] = changed("비노출군 대비", "과거 노출군 대비");
  run.ok("freeze", kw(plan(claim2, quotes2), linkOf(claim2)), "another comparator");
  const edit = (f: (rows: Obj[]) => void) => { const p = plan(); f(p.dimensions); return p; };
  const ONCE = "Account for each claim dimension exactly once", EXACT = "A claim component needs an exact manuscript excerpt";
  const refusals: [Obj, string | null, string][] = [
    [edit(rows => { rows.pop(); }), ONCE, "missing"],
    [edit(rows => { rows[6] = fresh(rows[0]); }), ONCE, "duplicate"],
    [edit(rows => { rows.push({ kind: "dosage", status: "present", quote: "HR", reason: "x" }); }), ONCE, "an unknown kind"],
    [edit(rows => { rows[1].quote = "HR 0.88"; }), EXACT, "not exact"],
    [edit(rows => { rows[1].quote = "   "; }), EXACT, "blank quote"],
    [edit(rows => { rows[6].quote = "성인"; }), "A not_stated dimension must have an empty quote", "absent quote"],
    [edit(rows => { Object.assign(rows[0], { status: "not_stated", quote: "" }); }), "Identify the citation's core assertion", "no assertion"],
    [edit(rows => { rows[0].quote = null; }), null, "quote type"],
    [edit(rows => { rows[2].kind = 3; }), null, "a numeric kind"],
  ];
  for (const [params, error, label] of refusals) run.fails("freeze", kw(params), error, label);
  run.fails("freeze", kw(plan(), { id: "l1" }), null, "a link without a claim");
  run.fails("freeze", kw(edit(rows => { rows.pop(); }), { id: "l1" }), ONCE, "the inventory before the claim");
  run.check();
});

test("aggregate as Python's", () => {
  const run = new Run();
  for (const verdicts of [[], ["supported"], ["supported", "partial"], ["contradicted", "supported"], ["unresolved", "unresolved"],
    ["unresolved", "supported"], ["partial"], ["unresolved", "contradicted"], ["partial", "unresolved"]]) run.ok("aggregate", { verdicts }, verdicts.join(","));
  run.check();
});

/** A frozen plan and its artifact, as test_reference_components.fixture registers it. */
function fixture(run: Run, claim = CLAIM, quotes: Obj = QUOTES, statuses: Obj = {}, sources?: Obj[], read?: [string, string][]) {
  const link = linkOf(claim);
  const componentPlan = run.ok("freeze", { document, job, link, params: plan(claim, quotes, statuses) }, "freeze for derive");
  return { link, artifact: artifactOf(componentPlan, sources, read) };
}

test("derive aggregates verdicts and coverage, and keeps unknowns visible", () => {
  const run = new Run();
  const { link, artifact } = fixture(run);
  const kw = (params: Obj, l: Obj = link, a: Obj = artifact) => ({ artifact: a, link: l, params });
  const normal = run.ok("derive", kw(submission(artifact)), "normal composite supported");
  assert.equal(normal.verdict, "supported");
  assert.equal(normal.coverageOrigin, c.DERIVATION);
  const partial = run.ok("derive", kw(submission(artifact, { comparator: "unresolved" })), "unread comparator");
  assert.equal(partial.verdict, "partial");
  run.fails("derive", kw({ ...submission(artifact, { comparator: "unresolved" }), question: "비교군을 확인해 주십시오." }),
    "A question needs a problematic component with read evidence", "an unknown alone");
  run.ok("derive", kw({ ...submission(artifact, { comparator: "partial" }), question: "비교군이 같은가?" }), "a partial component with a question");
  run.fails("derive", kw({ ...submission(artifact), question: "왜?" }), "Supported or unresolved comparisons must use question=null", "supported with a question");
  const unresolved = Object.fromEntries(KINDS.map(k => [k, "unresolved"]));
  run.ok("derive", kw(submission(artifact, unresolved)), "all unresolved");
  run.fails("derive", kw({ ...submission(artifact, unresolved), question: "왜?" }), "Supported or unresolved comparisons must use question=null", "unresolved with a question");
  // Contradicted comparator or model with the same number (test_same_number_different_...).
  for (const [from, to, kind] of [["비노출군 대비", "과거 노출군 대비", "comparator"], ["완전 조정 모형", "인구학적 조정 모형", "method_conditions"]]) {
    const [claim, quotes] = changed(from, to);
    const f = fixture(run, claim, quotes);
    const record = run.ok("derive", kw({ ...submission(f.artifact, { [kind]: "contradicted" }), question: "수치는 같지만 비교군 또는 모형이 출처와 같은가?" }, f.link, f.artifact), `contradicted ${kind}`);
    assert.equal(record.verdict, "contradicted");
  }
  // test_reference_agent: no sources acquired, the assertion alone, left unresolved.
  const bare = fixture(run, CLAIM, {}, {}, [], []);
  assert.deepEqual(bare.artifact.componentPlan.dimensions.map((d: Obj) => d.status), ["present", ...KINDS.slice(1).map(() => "not_stated")]);
  const none = run.ok("derive", kw({ question: null, reason: "출처 미확보", limits: "실재성 판정 아님",
    components: [{ componentId: bare.artifact.componentPlan.dimensions[0].id, verdict: "unresolved", reason: "출처 미확보", evidence: [] }] }, bare.link, bare.artifact), "no sources, unresolved");
  assert.equal(none.verdict, "unresolved");
  run.fails("derive", kw({ question: null, reason: "출처 미확보", limits: "실재성 판정 아님",
    components: [{ componentId: bare.artifact.componentPlan.dimensions[0].id, verdict: "supported", reason: "출처 미확보", evidence: [] }] }, bare.link, bare.artifact),
  "A component judgment needs actual read evidence", "no sources, supported");
  // Params key order and a stray top-level verdict keep their positions.
  const s = submission(artifact);
  run.ok("derive", kw({ verdict: "contradicted", components: s.components.map((r: Obj) => ({ evidence: r.evidence, verdict: r.verdict, componentId: r.componentId, reason: r.reason })), question: null, limits: s.limits, reason: s.reason }), "key order");
  // Reused selections are counted once; context stays in the read ledger.
  const wider = artifactOf(artifact.componentPlan, undefined, [["body-1", "table1"], ["body-1", "p1"], ["body-1", "p31"]]);
  const reused = run.ok("derive", kw(submission(wider), link, wider), "reused selections");
  assert.equal(reused.coverage[0].evidence.length, 3);
  run.check();
});

test("not_stated and uncertain dimensions keep their dispositions", () => {
  const run = new Run();
  const { link, artifact } = fixture(run);
  const absent = artifact.componentPlan.dimensions.find((d: Obj) => d.status === "not_stated");
  const kw = (params: Obj, l: Obj = link, a: Obj = artifact) => ({ artifact: a, link: l, params });
  const optional = submission(artifact);
  optional.components.push({ componentId: absent.id, verdict: "unresolved", reason: "No corresponding manuscript content", evidence: [], applicable: "model" });
  const record = run.ok("derive", kw(optional), "optional not_stated disposition");
  assert.equal(record.components.at(-1).applicable, false);
  for (const mode of ["supported", "partial", "contradicted", "evidence", "duplicate"]) {
    const params = submission(artifact);
    const row: Obj = { componentId: absent.id, verdict: "unresolved", reason: "Not applicable", evidence: [] };
    if (mode === "evidence") row.evidence = params.components[0].evidence;
    else if (mode !== "duplicate") row.verdict = mode;
    params.components.push(row);
    if (mode === "duplicate") params.components[params.components.length - 2] = fresh(row);
    run.fails("derive", kw(params), mode === "duplicate" ? "Assess every frozen component exactly once" : "A not_stated disposition must be unresolved with no evidence", `not_stated ${mode}`);
  }
  // An uncertain dimension: correctable, with details, once every evidence id is valid.
  const u = fixture(run, CLAIM, QUOTES, { comparator: "uncertain", certainty: "uncertain" });
  const params = submission(u.artifact);
  const got = run.fails("derive", kw(params, u.link, u.artifact),
    "An uncertain claim dimension must remain unresolved; the frozen plan cannot change", "uncertain judged", "CorrectableToolInput");
  const details = JSON.parse(got.details!);
  assert.equal(details.planUnchanged, true);
  assert.equal(details.components.length, 2);
  const fixed = fresh(params);
  for (const row of fixed.components) if (details.components.some((d: Obj) => d.componentId === row.componentId)) Object.assign(row, { verdict: "unresolved", evidence: [] });
  assert.equal(run.ok("derive", kw(fixed, u.link, u.artifact), "uncertain left unresolved").verdict, "partial");
  const forged = fresh(params);
  forged.components.at(-1).evidence = [{ selectionId: "FORGED" }];
  run.fails("derive", kw(forged, u.link, u.artifact), "Evidence selection must belong to one actually read cited source", "uncertain cannot mask a forged id");
  const noEvidence = fresh(params);
  noEvidence.components[0].evidence = [];
  run.fails("derive", kw(noEvidence, u.link, u.artifact), "A component judgment needs actual read evidence", "uncertain cannot mask missing evidence");
  run.check();
});

test("bad component accounting never saves or repairs (test_bad_component_accounting_never_saves_or_repairs)", () => {
  const run = new Run();
  const { link, artifact } = fixture(run);
  const kw = (params: Obj, l: Obj = link, a: Obj = artifact) => ({ artifact: a, link: l, params });
  const edit = (f: (p: Obj) => void) => { const p = submission(artifact); f(p); return p; };
  const EVERY = "Assess every frozen component exactly once", READ = "Evidence selection must belong to one actually read cited source";
  const refusals: [Obj, string | null, string][] = [
    [edit(p => { p.components.pop(); }), EVERY, "missing"],
    [edit(p => { p.components[p.components.length - 1] = fresh(p.components[0]); }), EVERY, "duplicate"],
    [edit(p => { p.components[0].componentId = "not-issued"; }), EVERY, "unknown"],
    [edit(p => { p.components[2].evidence = []; }), "A component judgment needs actual read evidence", "no evidence"],
    [edit(p => { p.components[0].evidence[0].selectionId = "not-read"; }), READ, "unread"],
    [edit(p => { p.components[0].evidence.push(fresh(p.components[0].evidence[0])); }), "Duplicate component evidence", "duplicate evidence"],
    [edit(p => { p.components[1].evidence = [{ selectionId: issued(artifact, "body-1", "p31")[0].selectionId }]; }), READ, "a block not read"],
    [edit(p => { delete p.question; }), null, "no question key"],
    [edit(p => { p.components[0].componentId = ["x"]; }), null, "an unhashable id"],
  ];
  for (const [params, error, label] of refusals) run.fails("derive", kw(params), error, label);
  // A wrong-reference field on evidence is the agent's schema to refuse; here it is ignored.
  run.ok("derive", kw(edit(p => { p.components[0].evidence[0].referenceId = "ref-0002"; })), "a retyped referenceId");
  run.fails("derive", kw(submission(artifact), link, { ...artifact, componentPlan: null }), "Freeze claim components before assessing sources", "no plan");
  run.fails("derive", kw(submission(artifact), linkOf(CLAIM + " "), artifact), "Freeze claim components before assessing sources", "claim changed");
  run.fails("derive", kw(submission(artifact), link, { ...artifact, componentPlan: undefined }), "Freeze claim components before assessing sources", "plan key absent");
  // A read source whose reference this citation does not cite.
  const stray = artifactOf(artifact.componentPlan, [...artifact.sources, { id: "body-3", referenceId: "ref-0003", blocks: BLOCKS }],
    [...artifact.read, ["body-3", "p31"]]);
  run.fails("derive", kw(edit(p => { p.components[0].evidence = [{ selectionId: issued(stray, "body-3", "p31")[0].selectionId }]; }), link, stray),
    "Component evidence must belong to a cited reference", "uncited reference");
  run.check();
});

test("per-reference coverage: no borrowed selections, unmapped references unresolved, the selection limit after union", () => {
  const run = new Run();
  const { link, artifact } = fixture(run);
  const kw = (params: Obj, l: Obj, a: Obj) => ({ artifact: a, link: l, params });
  // A second cited reference with its own source (test_per_reference_union_...).
  const two = linkOf(CLAIM, ["ref-0001", "ref-0002"]);
  const both = artifactOf(artifact.componentPlan, [...artifact.sources, { id: "second-source", referenceId: "ref-0002", kind: "fulltext", blocks: BLOCKS }],
    [...artifact.read, ["second-source", "p1"]]);
  const params = submission(both);
  params.components.at(-1).evidence = [{ selectionId: issued(both, "second-source", "p1")[0].selectionId }];
  const record = run.ok("derive", kw(params, two, both), "two references");
  assert.deepEqual(record.coverage.map((r: Obj) => r.verdict), ["partial", "partial"]);
  // An unmapped cited reference; a reference cited twice.
  assert.equal(run.ok("derive", kw(submission(artifact), two, artifact), "unmapped reference").coverage[1].evidence.length, 0);
  run.ok("derive", kw(submission(artifact), linkOf(CLAIM, ["ref-0001", "ref-0001"]), artifact), "a reference cited twice");
  // 8 unique selections pass, 9 do not, even with a correctable disposition pending.
  for (const count of [8, 9]) for (const uncertain of [false, true]) {
    const many = Array.from({ length: count }, (_, i) => ({ id: `p${i}`, locator: `p${i}`, text: `Public synthetic passage ${i} 😀` }));
    const f = fixture(run, CLAIM, QUOTES, uncertain ? { comparator: "uncertain" } : {}, [{ id: "body-1", referenceId: "ref-0001", blocks: many }], many.map(b => ["body-1", b.id] as [string, string]));
    const evidence = many.map(b => ({ selectionId: issued(f.artifact, "body-1", b.id)[0].selectionId }));
    const p = { reason: "Union limit", limits: "Structural only", question: null,
      components: f.artifact.componentPlan.dimensions.filter((d: Obj) => d.status !== "not_stated").map((d: Obj, i: number) => ({ componentId: d.id, verdict: "supported", reason: "Fixture", evidence: evidence.slice(i % 2, count) })) };
    if (count === c.MAX_SELECTIONS && !uncertain) assert.equal(run.ok("derive", kw(p, f.link, f.artifact), "8 unique").coverage[0].evidence.length, 8);
    else if (count === c.MAX_SELECTIONS) run.fails("derive", kw(p, f.link, f.artifact), "An uncertain claim dimension must remain unresolved; the frozen plan cannot change", "8 unique, uncertain", "CorrectableToolInput");
    else run.fails("derive", kw(p, f.link, f.artifact), "Too many unique evidence selections for one reference", `9 unique${uncertain ? ", uncertain" : ""}`);
  }
  run.check();
});

after(() => { if (compared) assert.ok(compared > 120, `only ${compared} compared calls`); });

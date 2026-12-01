/** Offline contract controls, including the Korean p106 failure shape; not model qualification. */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as c from "./reference-components.ts";
import * as selections from "./reference-selections.ts";
import { agentStart, agentTask, agentTool, agentReadResponse, agentFinish } from "./reference-agent.ts";
import { referenceStart } from "./reference-review.ts";
import { CONCERN_POLICY } from "./citation-concern.ts";
import { CorrectableToolInput, ReviewError } from "./errors.ts";

type Obj = Record<string, any>;
const claim = "PRISMA 2020 성명은 그 체크리스트를 체계적 문헌고찰의 수행 또는 방법론적 질을 평가하는 도구로 사용해서는 안 된다고 설명한다 [1].";
const document = { sha256: "synthetic-korean-uncertainty", segments: [
  { segment_id: "p", locator: "p", kind: "paragraph", text: claim },
  { segment_id: "h", locator: "h", kind: "heading", text: "References" },
  { segment_id: "r", locator: "r", kind: "paragraph", text: "[1] Page MJ. PRISMA 2020. BMJ. 2021;372:n71." },
] };
const link = { id: "l1", claim: { blockId: "p", quote: claim }, referenceIds: ["ref-0001"], priority: "normal", reason: "Synthetic control", version: 1 };
const job = { id: "j", componentUncertaintyPolicy: c.SOURCE_UNCERTAINTY };
// Actual public source wording read in the saved control, not invented evidence or an answer key.
const blocks = [
  { id: "p18", locator: "p18", text: "PRISMA 2020 should not be used to assess the conduct or methodological quality of systematic reviews; other tools exist for this purpose." },
  { id: "p6", locator: "p6", text: "The PRISMA 2020 statement consists of a 27-item checklist, an expanded checklist that details reporting recommendations for each item, the PRISMA 2020 abstract checklist, and revised flow diagrams for original and updated reviews" },
];
function fixture(basis = "source_verification", legacy = false) {
  const j: Obj = legacy ? { id: "j" } : job;
  const sid = c.claimSelections(document, j, link)[0].selectionId;
  const selected = { dimensions: Object.keys(c.DIMENSIONS).map(kind => {
    const status = ["assertion", "population_context"].includes(kind) ? "present" : kind === "method_conditions" ? "uncertain" : "not_stated";
    return { kind, status, selectionId: status === "not_stated" ? null : sid, reason: "원고 주장은 명확하며 출처의 성명/체크리스트 표현 확인이 필요하다.",
      ...(!legacy ? { uncertaintyBasis: status === "uncertain" ? basis : null } : {}) };
  }) };
  const normalized = c.resolvePlan(document, j, link, selected);
  const plan = c.freeze(document, j, link, normalized);
  const artifact: Obj = { jobId: "j", linkId: "l1", stage: "assess", done: false, sourceHash: "public-synthetic-source",
    componentContract: c.componentVersion(j), componentPlan: plan,
    ...(!legacy ? { componentUncertaintyPolicy: c.SOURCE_UNCERTAINTY } : {}),
    sources: [{ id: "body", referenceId: "ref-0001", kind: "fulltext", blocks }], read: [["body", "p18"], ["body", "p6"]] };
  const ids = blocks.map(b => selections.options(artifact, artifact.sources[0], b)[0][0].selectionId);
  const params: Obj = { reason: "성명과 체크리스트의 표현 범위를 실제 읽은 근거로 대조했다.", limits: "모델 판단이며 의미 지지의 인증이 아니다.", question: null,
    components: plan.dimensions.filter((d: Obj) => d.status !== "not_stated").map((d: Obj) => ({
      componentId: d.id, verdict: d.kind === "method_conditions" ? "partial" : "supported",
      reason: "성명 전체와 체크리스트라는 범위 차이가 있으나 원고의 좁은 표현이 독자를 오도한다고 판단하지 않는다.",
      evidence: ids.map(selectionId => ({ selectionId })),
      ...(!legacy ? { resolution: d.kind === "method_conditions" ? "p18은 질 평가 용도가 아님을 명시하고, p6은 체크리스트가 성명의 일부임을 보인다. 표현 범위를 좁힌 것은 타당하지만 부분 지지로 판단한다." : null } : {}),
    })) };
  return { selected, normalized, artifact, params, ids };
}
const method = (f: ReturnType<typeof fixture>) => f.params.components[2];
const correctable = (error: unknown) => error instanceof CorrectableToolInput && error.details.freshRetryAllowed === false && error.details.planUnchanged === true;

test("captured p106 shape preserves the model's genuine partial judgment without forcing source-check uncertainty unresolved", () => {
  const f = fixture(), before = structuredClone(f);
  const saved = c.derive(f.artifact, link, f.params);
  assert.equal(saved.verdict, "partial"); assert.equal(saved.question, null);
  assert.equal(saved.components[2].verdict, "partial"); assert.equal(saved.components[2].resolution, method(f).resolution);
  assert.equal(saved.components[2].evidence.length, 2); assert.equal(saved.coverage[0].evidence.length, 2);
  assert.equal(f.artifact.componentPlan.semanticCompletenessVerified, false); assert.deepEqual(f, before);
});

test("explicit source-check resolution permits model-authored supported or contradicted, not automatic promotion", () => {
  for (const verdict of ["supported", "contradicted", "unresolved"]) {
    const f = fixture(); method(f).verdict = verdict;
    if (verdict === "unresolved") { method(f).resolution = null; method(f).evidence = []; }
    if (verdict === "contradicted") f.params.question = "원고의 용도 설명이 읽은 출처와 다른가?";
    const saved = c.derive(f.artifact, link, f.params);
    assert.equal(saved.components[2].verdict, verdict); assert.equal(saved.verdict, verdict === "unresolved" ? "partial" : verdict);
  }
});

test("manuscript ambiguity cannot be resolved by source evidence or a persuasive rationale", () => {
  const f = fixture("manuscript_ambiguity"), before = structuredClone(f);
  assert.throws(() => c.derive(f.artifact, link, f.params), correctable); assert.deepEqual(f, before);
  method(f).verdict = "unresolved"; method(f).resolution = null; method(f).evidence = [];
  assert.equal(c.derive(f.artifact, link, f.params).verdict, "partial");
});

test("resolution nullable fields are explicitly validated, atomically, without new funding or a fresh retry", () => {
  for (const bad of [null, undefined, "", "  ", 1, [], {}, "😀".repeat(4001)]) {
    const f = fixture(); method(f).resolution = bad;
    const before = structuredClone(f);
    assert.throws(() => c.derive(f.artifact, link, f.params), correctable); assert.deepEqual(f, before);
  }
  const f = fixture(); method(f).verdict = "unresolved";
  assert.throws(() => c.derive(f.artifact, link, f.params), correctable);
  method(f).resolution = null; f.params.components[0].resolution = "Cannot reinterpret a present component as uncertain";
  assert.throws(() => c.derive(f.artifact, link, f.params), correctable);
});

test("read credit, exact selection ownership and bounds still reject before correctable disposition errors", () => {
  for (const mode of ["forged", "unread", "foreign", "missing", "duplicate"]) {
    const f = fixture(); method(f).resolution = null;
    if (mode === "forged") method(f).evidence = [{ selectionId: "sel-forged" }];
    if (mode === "unread") f.artifact.read = [];
    if (mode === "foreign") f.artifact.sources[0].referenceId = "ref-0002";
    if (mode === "missing") method(f).evidence = [];
    if (mode === "duplicate") method(f).evidence.push(method(f).evidence[0]);
    const before = structuredClone(f);
    assert.throws(() => c.derive(f.artifact, link, f.params), e => e instanceof ReviewError && !(e instanceof CorrectableToolInput));
    assert.deepEqual(f, before);
  }
});

test("basis is explicit, nullable only for unambiguous dispositions and bound into immutable v2 IDs", () => {
  const f = fixture(), alternate = fixture("manuscript_ambiguity");
  assert.notEqual(f.artifact.componentPlan.dimensions[4].id, alternate.artifact.componentPlan.dimensions[4].id);
  assert.equal(f.artifact.componentPlan.contract, c.SOURCE_VERSION);
  for (const [row, basis] of [[4, null], [4, "unknown"], [4, {}], [0, "source_verification"], [1, undefined]] as const) {
    const p: Obj = structuredClone(f.selected); p.dimensions[row].uncertaintyBasis = basis;
    assert.throws(() => c.resolvePlan(document, job, link, p), e => e instanceof CorrectableToolInput && e.details.freshRetryAllowed === false);
  }
  const forged = structuredClone(f.selected); forged.dimensions[4].selectionId = "claim-sel-forged";
  assert.throws(() => c.resolvePlan(document, job, link, forged), /issued for this exact/);
  const wrong = structuredClone(f.artifact); wrong.componentPlan.contract = c.VERSION;
  assert.throws(() => c.derive(wrong, link, f.params), /contract changed/);
});

test("historical v1 plans, schemas, IDs and uncertain dispositions are not silently upgraded", () => {
  const f = fixture("source_verification", true), before = structuredClone(f);
  assert.equal(f.artifact.componentPlan.contract, c.VERSION);
  assert.equal(c.assessmentSchema().properties.components.items.properties.resolution, undefined);
  assert.equal(c.selectionSchema([]).properties.dimensions.items.properties.uncertaintyBasis, undefined);
  assert.throws(() => c.derive(f.artifact, link, f.params), e => e instanceof CorrectableToolInput && e.details.freshRetryAllowed === undefined);
  assert.deepEqual(f, before);
});

test("new job/artifact markers are validated across task, tool, raw read and finish boundaries", () => {
  const state = agentStart(document, null, "j", referenceStart(document).entries, null, null, "", CONCERN_POLICY);
  assert.equal(state.jobs[0].componentUncertaintyPolicy, c.MEANING_UNCERTAINTY);
  const task = agentTask(document, state, "j", "index", null, "en");
  assert.equal(task.artifact.componentUncertaintyPolicy, c.MEANING_UNCERTAINTY);
  const bad = structuredClone(task.artifact); delete bad.componentUncertaintyPolicy;
  assert.throws(() => agentTool(document, state, bad, "read_reference", { sourceId: "manuscript", ids: ["p"] }), /policy changed/);
  assert.throws(() => agentReadResponse(document, state, bad, "read_scholarly_response", {}, {}), /policy changed/);
  const unknown = structuredClone(state); unknown.jobs[0].componentUncertaintyPolicy = "unknown";
  assert.throws(() => agentTask(document, unknown, "j", "index"), /Unknown reference component uncertainty/);
  assert.throws(() => agentFinish(document, unknown, "j", "complete"), /Unknown reference component uncertainty/);
  const old = agentStart(document, null, "old", referenceStart(document).entries);
  assert.equal(old.jobs[0].componentUncertaintyPolicy, undefined);
  const v2 = structuredClone(state); v2.jobs[0].componentUncertaintyPolicy = c.SOURCE_UNCERTAINTY;
  const v3 = structuredClone(state); v3.jobs[0].componentUncertaintyPolicy = c.CONTEXT_UNCERTAINTY;
  const v4 = structuredClone(state); v4.jobs[0].componentUncertaintyPolicy = c.READABLE_CONTEXT_UNCERTAINTY;
  for (const previous of [state, old, v2, v3, v4]) {
    const s = structuredClone(previous), prior = s.jobs[0]; prior.links = [link];
    const next = agentStart(document, s, "next", referenceStart(document).entries, prior.id, link.id, "Explicit synthetic reconsideration", CONCERN_POLICY);
    assert.equal(next.jobs[1].componentUncertaintyPolicy, prior.componentUncertaintyPolicy);
    const task = agentTask(document, next, "next", "prepare", link.id, "en");
    assert.equal(task.artifact.componentUncertaintyPolicy, prior.componentUncertaintyPolicy);
  }
});

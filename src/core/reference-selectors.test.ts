/** Offline regression for p110's copied receipt prefix/invented suffix, not model qualification. */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as selections from "./reference-selections.ts";
import { agentStart, agentTask, agentTool, agentReadResponse, agentFinish } from "./reference-agent.ts";
import { DIMENSIONS } from "./reference-components.ts";
import { referenceStart } from "./reference-review.ts";
import { CONCERN_POLICY, EXCLUSIVE_POLICY } from "./citation-concern.ts";
import { CorrectableToolInput, ReviewError } from "./errors.ts";

type Obj = Record<string, any>;
const fatal = (e: unknown) => e instanceof ReviewError && !(e instanceof CorrectableToolInput);
const block = { id: "p21", locator: "body:p21", text: "17 numbered items 😀\r\nProtocol reporting\r\nUnselected intervening row\r\n마지막 줄\r\n" };
function artifact() {
  return { jobId: "j", linkId: "l", sourceHash: "frozen-sources", evidenceInputPolicy: selections.INPUT_POLICY,
    sources: [{ id: "body", referenceId: "ref-0002", kind: "fulltext", blocks: [block,
      { id: "not-read", locator: "unread", text: "Preview is not a read" }] }], read: [["body", "p21"]] };
}

test("short source selectors resolve to unchanged exact canonical receipts and Unicode/CRLF spans", () => {
  const a = artifact(), s = a.sources[0], read = selections.readBlock(a, s, block);
  assert.deepEqual(read.evidenceOptions.map((q: Obj) => q.selectionId), ["ev.1.1.1", "ev.1.1.2", "ev.1.1.3", "ev.1.1.4", "ev.1.1.5"]);
  const units = selections.options(a, s, block)[0];
  for (const [i, option] of read.evidenceOptions.entries()) {
    const [rid, exact] = selections.resolveInputBound(a, option.selectionId);
    assert.equal(rid, "ref-0002"); assert.equal(exact.selectionId, units[i].selectionId);
    assert.match(exact.selectionId, /^sel-[a-f0-9]{24}$/);
    assert.equal(exact.quote, Array.from(block.text).slice(exact.span.start, exact.span.end).join(""));
    assert.deepEqual(exact, selections.resolveBound(a, exact.selectionId)[1]);
  }
  assert.equal(selections.resolveInputBound(a, "ev.1.1.5")[1].quote, "마지막 줄");
  assert.equal(selections.resolveInputBound(a, "ev.1.1.1")[1].quote, block.text);
});

test("selectors are frozen-source addresses, stable under read order and duplicate reads, not portable identities", () => {
  const a = artifact(), before = structuredClone(a), read = selections.readBlock(a, a.sources[0], block);
  a.read.unshift(["body", "not-read"]); a.read.push(["body", "p21"]);
  assert.deepEqual(selections.readBlock(a, a.sources[0], block), read);
  // A fresh task cannot borrow read credit, even though the local address syntax is the same.
  const fresh: Obj = { ...before, jobId: "another-job", linkId: "another-link", read: [] };
  assert.throws(() => selections.resolveInputBound(fresh, "ev.1.1.2"), fatal);
  fresh.read = [["body", "p21"]];
  const own = selections.resolveInputBound(fresh, "ev.1.1.2")[1];
  assert.notEqual(own.selectionId, selections.resolveInputBound(before, "ev.1.1.2")[1].selectionId);
  assert.throws(() => selections.resolveBound(before, own.selectionId), fatal);
});

test("unknown, mistyped, unread, manuscript and old hash inputs are fatal, never fuzzy repaired", () => {
  const a = artifact(), canonical = selections.options(a, a.sources[0], block)[0][0].selectionId;
  for (const input of [canonical, "sel-24a1f1e0d326198bc4995da7", "sel-24a1f1e0d320eb77a60d1e0d",
    "ev.1.2.1", "ev.2.1.1", "ev.1.1.6", "ev.01.1.1", "ev.1.1.0", "ev.1.1.2x", "EV.1.1.2",
    "ev.9007199254740993.1.1", " ev.1.1.2", "ev.1.1.2 ", "sel-manuscript", null, {}, 1]) {
    const before = structuredClone(a);
    assert.throws(() => selections.resolveInputBound(a, input), fatal, JSON.stringify(input));
    assert.deepEqual(a, before);
  }
  a.read = [];
  assert.throws(() => selections.resolveInputBound(a, "ev.1.1.1"), fatal, "outline/search/raw replies do not set current source reads");
});

test("source/reference identity and distinct nonadjacent line receipts survive local selection", () => {
  const a = artifact();
  a.sources.push({ ...a.sources[0], id: "other", referenceId: "ref-0001" }); a.read.push(["other", "p21"]);
  const one = selections.resolveInputBound(a, "ev.1.1.2"), other = selections.resolveInputBound(a, "ev.2.1.2");
  assert.equal(one[0], "ref-0002"); assert.equal(other[0], "ref-0001");
  assert.notEqual(one[1].selectionId, other[1].selectionId);
  assert.deepEqual(["ev.1.1.2", "ev.1.1.5"].map(id => selections.resolveInputBound(a, id)[1].quote), ["17 numbered items 😀", "마지막 줄"]);
  const long = { id: "long", locator: "long", text: Array.from({ length: 260 }, (_, i) => `Row ${i}`).join("\n") };
  a.sources[0].blocks.push(long); a.read.push(["body", "long"]);
  const read = selections.readBlock(a, a.sources[0], long);
  assert.equal(read.lineOptionsTruncated, true); assert.equal(read.evidenceOptions.length, 257);
  assert.throws(() => selections.resolveInputBound(a, "ev.1.3.258"), fatal);
});

function fixture(legacy = false, extraLines = 0, policy = CONCERN_POLICY) {
  const claim = "The PRISMA-P 2015 statement presents a 27-item checklist for systematic-review protocols [1].";
  const doc = { sha256: "synthetic-selector-regression", segments: [
    { segment_id: "p", locator: "p", kind: "paragraph", text: claim },
    { segment_id: "h", locator: "h", kind: "heading", text: "References" },
    { segment_id: "r", locator: "r", kind: "paragraph", text: "[1] Moher D. PRISMA-P 2015 statement. Systematic Reviews. 2015;4:1." },
  ] };
  let state = agentStart(doc, null, "job", referenceStart(doc).entries, null, null, "", policy);
  if (legacy) delete state.jobs[0].evidenceInputPolicy; // Historical v5, not silently upgraded.
  const link = { id: "link", claim: { blockId: "p", quote: claim }, referenceIds: ["ref-0001"], priority: "normal", reason: "Synthetic offline control", version: 1 };
  Object.assign(state.jobs[0], { links: [link], indexFinished: true, prepared: ["link"],
    inheritedCandidates: [{ id: "c", referenceId: "ref-0001", title: "PRISMA-P 2015 statement" }],
    bindings: { "ref-0001": { candidateId: "c", status: "machine_match" } } });
  state.sources = [{ id: "source", candidateId: "c", kind: "fulltext", blocks: [
    { id: "p21", locator: "p21", text: "The final PRISMA-P 2015 checklist contains 17 numbered items (26 including sub-items)."
      + Array.from({ length: extraLines }, (_, i) => `\nSynthetic extra row ${i}`).join("") },
    { id: "table53", locator: "Table 3", kind: "table", text: "Table 3\nPRISMA-P 2015 checklist: recommended items to include in a systematic review protocol\nItem | Description" },
  ] }];
  const task = agentTask(doc, state, "job", "assess", "link", "en"); let a = task.artifact;
  const tool = (name: string, params: Obj): Obj => { const r: any = agentTool(doc, state, a, name, params, "en"); state = r.state; a = r.artifact; return r.result; };
  tool("register_reference_components", { dimensions: Object.keys(DIMENSIONS).map(kind => ({ kind,
    status: ["assertion", "quantity", "population_context"].includes(kind) ? "present" : "not_stated",
    selectionId: ["assertion", "quantity", "population_context"].includes(kind) ? task.packet.componentAccounting.claimSelections[0].selectionId : null,
    uncertaintyBasis: null, reason: "Frozen manuscript-only component" })) });
  const read = tool("read_reference", { sourceId: "source", ids: ["p21", "table53"] });
  const ids = [read.blocks[0].evidenceOptions[0].selectionId, read.blocks[1].evidenceOptions[2].selectionId];
  const params: Obj = { reason: "The main item count is 17, not the stated 27.", limits: "Synthetic public wording only; not semantic certification.",
    question: "Should the main item count be corrected from 27 to 17?", questionBasis: a.componentPlan.dimensions.slice(0, 2).map((d: Obj) => d.id),
    components: a.componentPlan.dimensions.filter((d: Obj) => d.status === "present").map((d: Obj) => ({ componentId: d.id,
      verdict: d.kind === "population_context" ? "supported" : "contradicted", reason: "Model-authored comparison retained without repair.",
      evidence: [{ selectionId: ids[d.kind === "population_context" ? 1 : 0] }], resolution: null, interpretation: null, manuscriptEvidence: [], meaning: null })) };
  return { doc, task, tool, params, get state() { return state; }, get artifact() { return a; } };
}

for (const legacy of [false, true]) test(`captured numeric-mismatch shape ${legacy ? "keeps historical hash input" : "uses short selectors and saves original canonical evidence"}`, () => {
  const f = fixture(legacy), before = structuredClone(f.params);
  const result = f.tool("save_reference_assessment", f.params), saved = f.state.jobs[0].assessments[0];
  assert.equal(result.saved, "assessment-1"); assert.equal(saved.verdict, "contradicted");
  assert.equal(saved.question, before.question); assert.equal(saved.reason, before.reason); assert.deepEqual(f.params, before);
  assert.equal(saved.evidenceInputPolicy, legacy ? undefined : selections.INPUT_POLICY);
  assert.equal(saved.evidenceContract, selections.VERSION);
  assert.match(before.components[2].evidence[0].selectionId, legacy ? /^sel-/ : /^ev\./);
  for (const row of saved.components) for (const e of row.evidence) {
    assert.match(e.selectionId, /^sel-[a-f0-9]{24}$/);
    const { referenceId, ...exact } = e;
    assert.deepEqual(selections.resolveBound(f.artifact, e.selectionId), [referenceId, exact]);
  }
  assert.deepEqual(f.state.decisions, []); assert.deepEqual(f.state.meaningDecisions ?? [], []);
});

test("one invalid later selector atomically rejects otherwise valid components without an allowance/refill", () => {
  const f = fixture(), before = structuredClone({ state: f.state, artifact: f.artifact });
  f.params.components[2].evidence[0].selectionId += "x";
  assert.throws(() => f.tool("save_reference_assessment", f.params), fatal);
  assert.deepEqual({ state: f.state, artifact: f.artifact }, before);
  assert.equal(f.state.jobs[0].assessments.length, 0); assert.equal(f.artifact.done, false);
  assert.equal(f.task.contract.execution.freshRetryAllowed, false);
});

test("eight-selection union cap and stale source-binding rejection are unchanged for local inputs", () => {
  for (const count of [8, 9]) {
    const f = fixture(false, 9), read = f.tool("read_reference", { sourceId: "source", ids: ["p21"] });
    const evidence = read.blocks[0].evidenceOptions.slice(0, count).map((o: Obj) => ({ selectionId: o.selectionId }));
    for (const row of f.params.components) row.evidence = evidence;
    if (count === 8) {
      f.tool("save_reference_assessment", f.params);
      assert.equal(f.state.jobs[0].assessments[0].coverage[0].evidence.length, 8, "Reuse across components is counted once");
    } else {
      const before = structuredClone(f.state);
      assert.throws(() => f.tool("save_reference_assessment", f.params), /Too many unique evidence selections/);
      assert.deepEqual(f.state, before);
    }
  }
  const stale = fixture(); stale.state.sources[0].blocks[0].text += " Changed binding.";
  const before = structuredClone(stale.state);
  assert.throws(() => stale.tool("save_reference_assessment", stale.params), /Source bindings changed/);
  assert.deepEqual(stale.state, before);
});

test("comparison-only contradictions remain visible without an automatic question or change to the frozen gate", () => {
  const f = fixture(); f.params.question = null; f.params.questionBasis = [];
  f.params.noQuestionReason = "Model says this definite mismatch needs no question; preserve this judgment, do not certify it.";
  f.tool("save_reference_assessment", f.params);
  const saved = f.state.jobs[0].assessments[0];
  assert.equal(saved.verdict, "contradicted"); assert.equal(saved.question, null); assert.equal(saved.proposedQuestion, null);
  assert.equal(saved.noQuestionReason, f.params.noQuestionReason); assert.equal(saved.components[0].evidence.length, 1);
});

test("input policy is immutable across tool/raw-read/finish boundaries and inherited rather than upgrading old jobs", () => {
  for (const legacy of [false, true]) {
    const f = fixture(legacy), bad = structuredClone(f.artifact);
    bad.evidenceInputPolicy = legacy ? selections.INPUT_POLICY : undefined;
    assert.throws(() => agentTool(f.doc, f.state, bad, "read_reference", { sourceId: "source", ids: ["p21"] }), /input policy changed/);
    assert.throws(() => agentReadResponse(f.doc, f.state, bad, "read_scholarly_response", {}, {}), /input policy changed/);
    const unknown = structuredClone(f.state); unknown.jobs[0].evidenceInputPolicy = "unknown";
    assert.throws(() => agentTask(f.doc, unknown, "job", "assess", "link"), /Unknown reference evidence input policy/);
    assert.throws(() => agentFinish(f.doc, unknown, "job", "complete"), /Unknown reference evidence input policy/);
    const next = agentStart(f.doc, f.state, "next", referenceStart(f.doc).entries, "job", "link", "Explicit reconsideration", CONCERN_POLICY);
    assert.equal(next.jobs[1].evidenceInputPolicy, legacy ? undefined : selections.INPUT_POLICY);
  }
});

test("exclusive current tool saves the captured quantity question without representing both dispositions", () => {
  const f = fixture(false, 0, EXCLUSIVE_POLICY), spec = f.task.contract.tools.find((t: Obj) => t.name === "save_reference_assessment");
  assert.equal(spec.parameters.properties.question, undefined); assert.equal(spec.parameters.properties.noQuestionReason, undefined);
  assert.equal(f.task.artifact.concernInputPolicy, EXCLUSIVE_POLICY);
  const { question, ...rest } = f.params, input = { ...rest, concern: { kind: "question", text: question } };
  const before = structuredClone(input);
  assert.throws(() => f.tool("save_reference_assessment", { ...input, noQuestionReason: "This is a definite factual error." }), /Unexpected tool fields/);
  assert.equal(f.state.jobs[0].assessments.length, 0);
  f.tool("save_reference_assessment", input); const saved = f.state.jobs[0].assessments[0];
  assert.deepEqual(input, before); assert.equal(saved.question, question); assert.equal(saved.noQuestionReason, undefined);
  assert.deepEqual(saved.concernInput, input.concern); assert.equal(saved.concernPolicy, EXCLUSIVE_POLICY);
  assert.equal(saved.verdict, "contradicted"); assert.match(saved.components[0].evidence[0].selectionId, /^sel-/);
  assert.deepEqual(f.state.decisions, []);
});

test("exclusive input policy cannot be downgraded; reconsiderations preserve old or new disposition contracts", () => {
  for (const policy of [CONCERN_POLICY, EXCLUSIVE_POLICY]) {
    const f = fixture(false, 0, policy), bad = structuredClone(f.artifact);
    bad.concernInputPolicy = policy === EXCLUSIVE_POLICY ? undefined : EXCLUSIVE_POLICY;
    assert.throws(() => agentTool(f.doc, f.state, bad, "read_reference", { sourceId: "source", ids: ["p21"] }), /concern input policy changed/);
    assert.throws(() => agentReadResponse(f.doc, f.state, bad, "read_scholarly_response", {}, {}), /concern input policy changed/);
    for (const requested of [null, CONCERN_POLICY, EXCLUSIVE_POLICY]) {
      const next = agentStart(f.doc, f.state, "next", referenceStart(f.doc).entries, "job", "link", "Explicit reconsideration", requested);
      assert.equal(next.jobs[1].concernPolicy, policy);
      assert.equal(next.jobs[1].componentUncertaintyPolicy, f.state.jobs[0].componentUncertaintyPolicy);
      assert.equal(next.jobs[1].evidenceInputPolicy, f.state.jobs[0].evidenceInputPolicy);
      const task = agentTask(f.doc, next, "next", "prepare", "link");
      assert.equal(task.artifact.concernInputPolicy, policy === EXCLUSIVE_POLICY ? EXCLUSIVE_POLICY : undefined);
    }
  }
});

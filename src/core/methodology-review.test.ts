import assert from "node:assert/strict";
import { test } from "node:test";
import { METHODOLOGY_PROFILES } from "./methodology-profiles.ts";
import { passagePlan, passageStart, passageOpenUnit, passageTool, passageFinish, passageUserAction } from "./passage-review.ts";
import { CorrectableToolInput, ReviewError } from "./errors.ts";

type Obj = Record<string, any>;
const document = { sha256: "synthetic-methods", segments: [
  { segment_id: "h", kind: "heading", locator: "h", text: "Methods" },
  { segment_id: "s1", kind: "paragraph", locator: "p1", text: "We mapped implementation reports, not treatment effects.\nWe nevertheless recommend the treatment as effective." },
  { segment_id: "h2", kind: "heading", locator: "h2", text: "Limitations" },
  { segment_id: "s2", kind: "paragraph", locator: "p2", text: "Effectiveness cannot be inferred from this mapping study." },
] };
function fixture(focus = "scoping-review", publicationPolicy?: string) {
  const state = passageStart(document, null, "job", "passage_scan", null, null, "", focus);
  if (publicationPolicy !== undefined) state.jobs[0].publicationPolicy = publicationPolicy;
  const opened = passageOpenUnit(document, state, "job", state.units[0].id, "en");
  let current = opened.state;
  const tool = (name: string, params = {}) => {
    const r = passageTool(document, current, opened.attemptId, name, params, "en"); current = r.state; return r;
  };
  const reconstruction = (selectionIds: string[], overrides: Obj = {}) => ({ relevance: "applicable", explanation: "Mapping question and conclusion compared.",
    facts: [{ role: "aim", summary: "Maps reports, not treatment effects.", selectionIds }],
    scopeLimits: ["Original studies were not checked."], coverageGaps: [], ...overrides });
  const candidate = (id: string, overrides: Obj = {}) => ({ concernDomain: "study_or_argument", kind: "methodological_concern", targetSelectionId: id,
    title: "Mapping versus effectiveness", question: "What supports the effectiveness recommendation?", reason: "The reported mapping design does not supply that comparison.",
    impact: "Recommendation strength", authorAnswer: "The manuscript explicitly limits causal interpretation.",
    evidenceSelectionIds: [id], support: "manuscript_methodology", authorAnswerStatus: "does_not_answer",
    criterionId: "question", methodConsequence: "Effectiveness is outside the reported mapping question.",
    methodEvidenceSelectionIds: [id], counterEvidenceSelectionIds: [], ...overrides });
  return { opened, tool, reconstruction, candidate, state: () => current };
}

test("method profiles select a packaged language-specific skill without changing old prose contracts", () => {
  assert.equal(passagePlan(document).reviewFocus, undefined);
  for (const focus of Object.keys(METHODOLOGY_PROFILES)) {
    const f = fixture(focus), c = f.opened.contract;
    assert.equal(f.opened.packet.reviewFocus, focus);
    assert.equal(c.skill.name, focus === "qualitative-study" ? "qualitative-review" : "methodology-review");
    assert.match(c.skill.content, /Write interpretation in English/);
    assert.match(c.system, /writing in English/);
    assert.ok(c.tools.some((t: Obj) => t.name === "save_method_reconstruction"));
    assert.ok(!c.tools.some((t: Obj) => /calculator|fetch|shell|adopt/.test(t.name)));
    assert.deepEqual(f.opened.packet.methodology, METHODOLOGY_PROFILES[focus as keyof typeof METHODOLOGY_PROFILES]);
  }
  assert.throws(() => passagePlan(document, null, "made-up"), /Choose prose or/);
});

test("actual reading and one frozen reconstruction precede methodology appraisal and completion", () => {
  const f = fixture();
  assert.throws(() => f.tool("save_method_reconstruction", f.reconstruction(["forged"])), /Read the assigned/);
  const id = f.tool("read_segment").result.selections[0].selectionId;
  assert.throws(() => f.tool("finish_segment"), /reconstruction before/);
  assert.throws(() => f.tool("save_candidate", f.candidate(id)), /reconstruction before/);
  assert.throws(() => f.tool("save_method_reconstruction", f.reconstruction(["forged"])), /actually read/);
  assert.throws(() => f.tool("save_method_reconstruction", f.reconstruction([])), /Every reconstructed fact/);
  assert.throws(() => f.tool("save_method_reconstruction", f.reconstruction([id], { facts: [] })), /source-bound/);
  f.tool("save_method_reconstruction", f.reconstruction([id]));
  assert.throws(() => f.tool("save_method_reconstruction", f.reconstruction([id])), /already frozen/);
  assert.equal(f.state().attempts[0].reconstruction.facts[0].evidence[0].quote, document.segments[1].text);
  assert.equal(f.tool("finish_segment").done, true);
  assert.equal(f.state().candidates.length, 0);
});

test("method candidates are bound to selected criteria, reconstructed facts and actual counterevidence", () => {
  const f = fixture(), id = f.tool("read_segment").result.selections[0].selectionId;
  f.tool("save_method_reconstruction", f.reconstruction([id]));
  const contextId = f.tool("read_passages", { blockId: "s2", after: 0 }).result.selections[0].selectionId;
  assert.throws(() => f.tool("save_candidate", f.candidate(id, { criterionId: "mandatory_grade" })), /Unknown tool value/);
  assert.throws(() => f.tool("save_candidate", f.candidate(id, { methodEvidenceSelectionIds: [contextId] })), /frozen reconstruction/);
  assert.throws(() => f.tool("save_candidate", f.candidate(id, { counterEvidenceSelectionIds: ["forged"] })), /actually read/);
  assert.throws(() => f.tool("save_candidate", f.candidate(contextId)), /inside the assigned/);
  f.tool("save_candidate", f.candidate(id, { counterEvidenceSelectionIds: [contextId] }));
  const c = f.state().candidates[0];
  assert.equal(c.reviewFocus, "scoping-review"); assert.equal(c.criterionId, "question");
  assert.equal(c.counterEvidence[0].quote, document.segments[3].text);
  assert.equal(c.methodEvidence[0].selectionId, id);
  assert.equal(c.actor, "model"); assert.equal(f.state().decisions.length, 0);
});

test("a rejected reconstruction ID can be selected again without inventing evidence or freezing partial facts", () => {
  const f = fixture(), id = f.tool("read_segment").result.selections[0].selectionId;
  const before = structuredClone(f.state());
  for (const ids of [[id + "x"], [id, id]]) {
    assert.throws(() => f.tool("save_method_reconstruction", f.reconstruction(ids)), (e: unknown) =>
      e instanceof CorrectableToolInput && e.details.reconstructionSaved === false
      && e.details.noAutomaticCorrection === true && e.details.noNewReadCredit === true
      && Array.isArray(e.details.availableSelections) && e.details.availableSelections[0].selectionId === id);
    assert.deepEqual(f.state(), before);
  }
  f.tool("save_method_reconstruction", f.reconstruction([id]));
  assert.equal(f.state().attempts[0].reconstruction.facts[0].evidence[0].selectionId, id);
  assert.throws(() => f.tool("save_method_reconstruction", f.reconstruction([id])), /already frozen/);
  assert.throws(() => f.tool("save_candidate", f.candidate(id, {methodEvidenceSelectionIds: [id + "x"]})),
    (e: unknown) => e instanceof ReviewError && !(e instanceof CorrectableToolInput));
});

test("short method handles keep exact source bindings, stable rereads and strict attempt ownership; historical jobs keep hashes", () => {
  const f = fixture(), first = f.tool("read_segment").result.selections[0];
  assert.equal(first.selectionId, "u1s1"); assert.equal(first.bindingId, undefined);
  assert.match(f.state().attempts[0].read[0].bindingId, /^psel-/);
  const receipts = structuredClone(f.state().attempts[0].read);
  assert.deepEqual(f.tool("read_segment").result.selections[0], first);
  assert.deepEqual(f.state().attempts[0].read, receipts);
  f.tool("save_method_reconstruction", f.reconstruction([first.selectionId]));
  assert.throws(() => f.tool("save_candidate", f.candidate(first.selectionId, {methodEvidenceSelectionIds: ["u1s999"]})), /actually read/);
  assert.throws(() => f.tool("save_candidate", f.candidate(first.selectionId, {methodEvidenceSelectionIds: [f.state().attempts[0].read[0].bindingId]})), /actually read/);
  f.tool("finish_segment");
  let state = passageOpenUnit(document, f.state(), "job", f.state().units[1].id, "en");
  const read = passageTool(document, state.state, state.attemptId, "read_segment", {}, "en");
  assert.equal(read.result.selections[0].selectionId, "u2s1");
  state = {...state, state: read.state};
  const reconstructed = passageTool(document, state.state, state.attemptId, "save_method_reconstruction", f.reconstruction(read.state.attempts[1].read.map((q:Obj)=>q.selectionId)), "en");
  assert.throws(() => passageTool(document, reconstructed.state, state.attemptId, "save_candidate", f.candidate("u2s1", {evidenceSelectionIds: ["u1s1"]}), "en"), /actually read/);
  const old = passageStart(document, null, "old", "passage_scan", null, null, "", "quantitative");
  delete old.jobs[0].selectionPolicy;
  delete old.jobs[0].unitBudgetPolicy;
  const legacy = passageOpenUnit(document, old, "old", old.units[0].id, "en");
  assert.equal(legacy.contract.unitBudgetPolicy, undefined);
  const legacyRead = passageTool(document, legacy.state, legacy.attemptId, "read_segment", {}, "en");
  assert.match(legacyRead.result.selections[0].selectionId, /^psel-/);
  assert.equal(legacyRead.result.selections[0].bindingId, undefined);
});

test("fact roles are bounded descriptive metadata, never criterion permissions or evidence credit", () => {
  for (const role of ["scope", "future_work", "author qualification"]) {
    const f = fixture(), id = f.tool("read_segment").result.selections[0].selectionId;
    f.tool("save_method_reconstruction", f.reconstruction([id], {facts: [{role, summary: "Source-bound descriptive fact.", selectionIds: [id]}]}));
    assert.equal(f.state().attempts[0].reconstruction.facts[0].role, role);
    assert.throws(() => f.tool("save_candidate", f.candidate(id, {criterionId: "future_work"})), /Unknown tool value/);
  }
  for (const role of ["", "x".repeat(65)]) {
    const f = fixture(), id = f.tool("read_segment").result.selections[0].selectionId;
    assert.throws(() => f.tool("save_method_reconstruction", f.reconstruction([id], {facts: [{role, summary: "Fact.", selectionIds: [id]}]})), /Missing or oversized text/);
    assert.equal(f.state().attempts[0].reconstruction, undefined);
  }
});

test("methodology classifications cannot silently default; only known-read binding mistakes are correctable", () => {
  const f = fixture(), id = f.tool("read_segment").result.selections[0].selectionId;
  const receipt = f.tool("save_method_reconstruction", f.reconstruction([id]));
  assert.deepEqual(receipt.result.methodEvidenceSelectionIds, [id]);
  const frozen = structuredClone(f.state().attempts[0].reconstruction);
  const missing: Obj = f.candidate(id); delete missing.support; delete missing.authorAnswerStatus;
  assert.throws(() => f.tool("save_candidate", missing), (e: unknown) => e instanceof CorrectableToolInput
    && Array.isArray(e.details.requiredFields) && e.details.requiredFields.length === 2 && e.details.candidateSaved === false);
  assert.equal(f.state().observations.length, 0); assert.equal(f.state().candidates.length, 0);
  const contextId = f.tool("read_passages", { blockId: "s2", after: 0 }).result.selections[0].selectionId;
  assert.throws(() => f.tool("save_candidate", f.candidate(id, { methodEvidenceSelectionIds: [contextId] })),
    (e: unknown) => e instanceof CorrectableToolInput && Array.isArray(e.details.allowedSelectionIds)
      && e.details.allowedSelectionIds[0] === id && e.details.noNewFacts === true);
  assert.throws(() => f.tool("save_candidate", f.candidate(id, { methodEvidenceSelectionIds: ["forged"] })),
    (e: unknown) => e instanceof ReviewError && !(e instanceof CorrectableToolInput));
  assert.deepEqual(f.state().attempts[0].reconstruction, frozen);
  f.tool("save_candidate", f.candidate(id));
  assert.equal(f.state().candidates[0].classificationPolicy, "methodology-explicit-classification-1");
});

test("reporting gaps do not assert an omitted procedure; uncertainty and non-assessability stay observations", () => {
  for (const [kind, status, published] of [["reporting_gap", "does_not_answer", false], ["methodological_concern", "uncertain", false],
    ["methodological_concern", "answers", false], ["not_assessable", "does_not_answer", false]] as const) {
    const f = fixture(), id = f.tool("read_segment").result.selections[0].selectionId;
    f.tool("save_method_reconstruction", f.reconstruction([id]));
    f.tool("save_candidate", f.candidate(id, { kind, authorAnswerStatus: status }));
    assert.equal(f.state().candidates.length, published ? 1 : 0);
    assert.equal(f.state().observations.length, published ? 0 : 1);
    if (kind === "reporting_gap") {
      assert.equal(f.state().observations[0].procedureOmitted, false);
      assert.equal(f.state().observations[0].absenceScope, "not_located_in_recorded_reading");
      assert.deepEqual(f.state().observations[0].publicationReview.holds, ["reporting_gap_incomplete_reading"]);
    }
  }
});

test("recurrence across unit IDs, wording, support and criteria is held without rewriting the first question", () => {
  const f = fixture(), first = f.tool("read_segment").result.selections[0].selectionId;
  const context = f.tool("read_passages", {blockId: "s2", after: 0}).result.selections[0].selectionId;
  f.tool("save_method_reconstruction", f.reconstruction([first, context]));
  f.tool("save_candidate", f.candidate(first, {evidenceSelectionIds: [first, context]}));
  const original = structuredClone(f.state().candidates[0]); f.tool("finish_segment");
  const opened = passageOpenUnit(document, f.state(), "job", f.state().units[1].id, "en"); let state = opened.state;
  const tool = (name: string, params = {}) => { const r = passageTool(document, state, opened.attemptId, name, params, "en"); state = r.state; return r; };
  const target = tool("read_segment").result.selections[0].selectionId;
  const other = tool("read_passages", {blockId: "s1", after: 0}).result.selections[0].selectionId;
  assert.notEqual(target, context);
  tool("save_method_reconstruction", f.reconstruction([target, other]));
  const result = tool("save_candidate", f.candidate(target, {kind: "inconsistency", criterionId: "consistency",
    support: "explicit_textual_difference", question: "A differently worded question about the same two statements?",
    evidenceSelectionIds: [target, other], methodEvidenceSelectionIds: [target, other]}));
  assert.equal(state.candidates.length, 1); assert.deepEqual(state.candidates[0], original);
  assert.equal(state.observations.length, 1);
  assert.deepEqual(result.result.publicationReview.possibleDuplicateOf, ["P1"]);
  assert.deepEqual(result.result.publicationReview.holds, ["previous_source_grounds"]);
  assert.equal(result.result.publicationReview.semanticEquivalenceVerified, false);
  assert.equal(state.observations[0].question, "A differently worded question about the same two statements?");
  tool("finish_segment");
  assert.ok(state.attempts.every((a: Obj) => a.status === "complete"));
  const promoted = passageUserAction(document, state, "promote", "O1", 1, "I judge this to be a distinct issue.", null,
    "Reviewer-owned distinct question?", "Distinct issue");
  assert.equal(promoted.candidates[1].actor, "reviewer"); assert.equal(promoted.candidates[1].publicationBasis, "reviewer_override");
  assert.deepEqual(promoted.observations, state.observations);
});

test("reporting-gap publication requires complete current-task prose receipts, not searches or earlier tasks", () => {
  const f = fixture(), id = f.tool("read_segment").result.selections[0].selectionId;
  f.tool("save_method_reconstruction", f.reconstruction([id]));
  f.tool("search_source", {query: "unreported procedure"});
  f.tool("save_candidate", f.candidate(id, {kind: "reporting_gap"}));
  assert.equal(f.state().candidates.length, 0);
  assert.equal(f.state().observations[0].publicationReview.reportingGapCoverage.complete, false);
  f.tool("read_passages", {blockId: "s2", after: 0});
  f.tool("save_candidate", f.candidate(id, {kind: "reporting_gap"}));
  assert.equal(f.state().candidates.length, 0, "A held proposal cannot be automatically promoted by repeating it");
  assert.deepEqual(f.state().observations[1].publicationReview.possibleDuplicateOf, ["O1"]);
  const complete = fixture(), completeId = complete.tool("read_segment").result.selections[0].selectionId;
  complete.tool("read_passages", {blockId: "s2", after: 0});
  complete.tool("save_method_reconstruction", complete.reconstruction([completeId]));
  complete.tool("save_candidate", complete.candidate(completeId, {kind: "reporting_gap"}));
  assert.equal(complete.state().candidates.length, 1);
  assert.equal(complete.state().candidates[0].publicationReview.reportingGapCoverage.complete, true);
  assert.equal(complete.state().candidates[0].publicationReview.reportingGapCoverage.absenceVerified, false);
  assert.equal(complete.state().candidates[0].procedureOmitted, false);
  const old = fixture(); delete old.state().jobs[0].publicationPolicy;
  const oldId = old.tool("read_segment").result.selections[0].selectionId;
  old.tool("save_method_reconstruction", old.reconstruction([oldId]));
  old.tool("save_candidate", old.candidate(oldId, {kind: "reporting_gap"}));
  assert.equal(old.state().candidates.length, 1); assert.equal(old.state().candidates[0].publicationReview, undefined);
});

test("fresh-unit counterevidence relabelling is held by v2 while frozen v1 jobs retain their behavior", () => {
  for (const policy of ["method-source-publication-2", "method-source-publication-1"]) {
    const f = fixture("scoping-review", policy), first = f.tool("read_segment").result.selections[0].selectionId;
    const context = f.tool("read_passages", {blockId: "s2", after: 0}).result.selections[0].selectionId;
    assert.equal(f.opened.packet.publicationPolicy.version, policy);
    assert.equal(f.opened.packet.publicationPolicy.sourceRoles?.includes("counterEvidence"), policy.endsWith("2") ? true : undefined);
    f.tool("save_method_reconstruction", f.reconstruction([first]));
    f.tool("save_candidate", f.candidate(first, {counterEvidenceSelectionIds: [context]}));
    const original = structuredClone(f.state().candidates[0]); f.tool("finish_segment");
    const opened = passageOpenUnit(document, f.state(), "job", f.state().units[1].id, "en"); let state = opened.state;
    const tool = (name: string, params = {}) => {const r = passageTool(document, state, opened.attemptId, name, params, "en"); state = r.state; return r;};
    const target = tool("read_segment").result.selections[0].selectionId;
    const other = tool("read_passages", {blockId: "s1", after: 0}).result.selections[0].selectionId;
    assert.notEqual(target, context);
    tool("save_method_reconstruction", f.reconstruction([target, other]));
    tool("save_candidate", f.candidate(target, {evidenceSelectionIds: [target, other], methodEvidenceSelectionIds: [target, other]}));
    assert.deepEqual(state.candidates[0], original);
    assert.equal(state.candidates.length, policy.endsWith("2") ? 1 : 2);
    if (policy.endsWith("2")) {
      assert.deepEqual(state.observations[0].publicationReview.possibleDuplicateOf, ["P1"]);
      assert.equal(state.observations[0].publicationReview.policy, policy);
      const promoted = passageUserAction(document, state, "promote", "O1", 1, "A distinct concern in my judgment.", null, "Reviewer question?", "Distinct");
      assert.equal(promoted.candidates[1].publicationBasis, "reviewer_override");
      assert.deepEqual(promoted.observations, state.observations);
    }
    tool("finish_segment");
    assert.ok(state.attempts.every((a: Obj) => a.status === "complete"));
  }
});

test("non-applicable or unassessable segments can finish empty but cannot publish concerns", () => {
  for (const relevance of ["not_applicable", "not_assessable"]) {
    const f = fixture(), id = f.tool("read_segment").result.selections[0].selectionId;
    f.tool("save_method_reconstruction", f.reconstruction([id], { relevance }));
    assert.throws(() => f.tool("save_candidate", f.candidate(id)), /cannot publish/);
    assert.equal(f.tool("finish_segment").done, true);
  }
});

test("coverage gaps are task-bound and separate from ordinary manuscript-only limits", () => {
  const f = fixture(), id = f.tool("read_segment").result.selections[0].selectionId;
  assert.throws(() => f.tool("save_method_reconstruction", f.reconstruction([id], { coverageGaps: [{ blockIds: ["s2"], detail: "Other unit" }] })), /assigned segment/);
  f.tool("save_method_reconstruction", f.reconstruction([id], { coverageGaps: [{ blockIds: ["s1"], detail: "Procedure not interpretable from the displayed paragraph." }] }));
  const r = f.state().attempts[0].reconstruction;
  assert.equal(r.scopeLimits.length, 1); assert.equal(r.coverageGaps.length, 1); assert.equal(r.modelJudgment, true);
});

test("focus cannot restart an attempted unit or reinterpret historical prose ledgers", () => {
  const f = fixture(); f.tool("read_segment");
  const id = f.state().attempts[0].read[0].selectionId;
  f.tool("save_method_reconstruction", f.reconstruction([id])); f.tool("finish_segment");
  const state = passageFinish(document, f.state(), "job", "stopped", "Reviewer stopped.");
  assert.throws(() => passagePlan(document, state, "quantitative"), /focus is frozen/);
  assert.throws(() => passageStart(document, state, "other", "passage_scan", null, null, "", "prose"), /focus is frozen/);
  const next = passageStart(document, state, "remaining", "passage_scan");
  assert.deepEqual(next.jobs.at(-1).unitIds, [state.units[1].id]);
  assert.throws(() => passageOpenUnit(document, next, "remaining", state.units[0].id), /not admitted/);
  const old = passageStart(document, null, "old", "passage_scan");
  assert.throws(() => passagePlan(document, old, "scoping-review"), /focus is frozen/);
});

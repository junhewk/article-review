import assert from "node:assert/strict";
import { test } from "node:test";
import { INDEPENDENT_REVIEWS, passagePlan, passageStart, passageOpenUnit, passageTool, passageFinish } from "./passage-review.ts";

const document = {sha256: "synthetic-independent-reviews", segments: [
  {segment_id: "s1", kind: "paragraph", locator: "p1", text: "Only Group A participated; the conclusion is stated for everyone."},
]};

function scan(state: any, focus: string, id: string, legacy = false) {
  state = passageStart(document, state, id, "passage_scan", null, null, "", focus, !legacy);
  const opened = passageOpenUnit(document, state, id, state.units[0].id, "en");
  state = opened.state;
  const tool = (name: string, params = {}) => {
    const r = passageTool(document, state, opened.attemptId, name, params, "en"); state = r.state; return r;
  };
  const read = tool("read_segment").result.selections.map((r: any) => r.selectionId);
  if (focus !== "prose") tool("save_method_reconstruction", {relevance: "applicable", explanation: "Synthetic reported sampling scope.",
    facts: [{role: "procedure", summary: "Reported population scope.", selectionIds: read}], scopeLimits: ["Manuscript only."], coverageGaps: []});
  const candidate = {concernDomain: "study_or_argument", kind: "scope_shift", targetSelectionId: read[0], title: "Synthetic scope question",
    question: "How is the broader scope justified?", reason: "Reported scope differs.", impact: "Interpretation scope.", authorAnswer: "No wider sample is described.",
    evidenceSelectionIds: read, support: "explicit_textual_difference", authorAnswerStatus: "does_not_answer",
    ...(focus === "prose" ? {} : {criterionId: "consistency", methodConsequence: "Interpretation of the study population.", methodEvidenceSelectionIds: read, counterEvidenceSelectionIds: []})};
  return {packet: opened.packet, tool, state: () => state, save: () => tool("save_candidate", candidate), finish() {
    tool("finish_segment"); return passageFinish(document, state, id, "complete");
  }};
}

for (const order of [["prose", "quantitative"], ["quantitative", "prose"]]) {
  test(`independent reviews preserve one traversal each in order ${order.join(" then ")}`, () => {
    const first = scan(null, order[0], "first"); first.save();
    const saved = first.finish(), original = structuredClone(saved);
    assert.equal(passagePlan(document, saved, order[0], true).remaining.length, 0);
    assert.equal(passagePlan(document, saved, order[1], true).remaining.length, 1);
    const second = scan(saved, order[1], "second");
    assert.deepEqual(second.packet.registry, []);
    const before = structuredClone(second.state());
    assert.throws(() => second.tool("link_candidate", {candidateId: "P1", role: "restates", note: "Foreign review", selectionIds: second.state().attempts.at(-1).read.map((r: any) => r.selectionId)}), /within its review module/);
    assert.deepEqual(second.state(), before);
    second.save(); const done = second.finish();
    assert.deepEqual(done.jobs[0], original.jobs[0]); assert.deepEqual(done.attempts[0], original.attempts[0]); assert.deepEqual(done.candidates[0], original.candidates[0]);
    assert.equal(done.candidates.length, 2, "one module's source grounds do not suppress a concern in the other");
    assert.deepEqual(done.candidates.map((c: any) => c.id), ["P1", "P2"]);
    for (const focus of order) assert.equal(passagePlan(document, done, focus, true).remaining.length, 0);
    // Either module may scan again.
    assert.equal(passageStart(document, done, "again", "passage_scan", null, null, "", order[0], true).jobs.at(-1).unitIds.length, done.units.length);
    assert.throws(() => passagePlan(document, done, "scoping-review", true), /focus is frozen/);
    assert.ok(done.jobs.every((j: any) => j.traversalPolicy === INDEPENDENT_REVIEWS));
  });
}

test("a new independently approved review preserves historical jobs and binds reconsideration to its original module", () => {
  const old = scan(null, "prose", "legacy", true); old.save();
  const saved = old.finish(), historical = structuredClone(saved);
  assert.throws(() => passagePlan(document, saved, "quantitative"), /focus is frozen/);
  const method = scan(saved, "quantitative", "method"); method.save(); const done = method.finish();
  assert.deepEqual(done.jobs[0], historical.jobs[0]); assert.deepEqual(done.attempts[0], historical.attempts[0]);
  assert.deepEqual(done.candidates[0], historical.candidates[0]);
  const reconsider = passageStart(document, done, "reconsider", "passage_reconsider", "P1", 1, "Reviewer reason", undefined, true);
  assert.equal(reconsider.jobs.at(-1).reviewModule, "prose");
  assert.throws(() => passageStart(document, done, "wrong", "passage_reconsider", "P1", 1, "Reviewer reason", "quantitative", true), /retain the candidate/);
  assert.throws(() => passagePlan(document, done, "prose", "true"), /Unknown section traversal policy/);
});

test("a failed review keeps its record; either module may scan again", () => {
  const first = scan(null, "prose", "failed-prose");
  const failed = passageFinish(document, first.state(), "failed-prose", "failed", "Synthetic interruption");
  const original = structuredClone(failed);
  const method = scan(failed, "quantitative", "methodology"); const done = method.finish();
  assert.deepEqual(done.jobs[0], original.jobs[0]); assert.deepEqual(done.attempts[0], original.attempts[0]);
  assert.equal(done.attempts[0].status, "failed"); assert.equal(done.attempts[1].status, "complete");
  assert.deepEqual(passagePlan(document, done, "prose", true).remaining, []);
  assert.deepEqual(passagePlan(document, done, "quantitative", true).remaining, []);
  const retry = passageStart(document, done, "retry", "passage_scan", null, null, "", "prose", true);
  assert.equal(passageOpenUnit(document, retry, "retry", done.units[0].id).state.attempts.length, done.attempts.length + 1);
});

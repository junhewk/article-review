import assert from "node:assert/strict";
import { test } from "node:test";
import { CONCERN_POLICY, EXCLUSIVE_POLICY, decodeConcern, concernDisposition } from "./citation-concern.ts";
import { ReviewError } from "./errors.ts";
import { CorrectableToolInput } from "./errors.ts";

test("a definite contradiction cannot silently omit the concern decision", () => {
  const failure = { verdict: "contradicted", question: null, reason: "The manuscript directly inverts the source's stated target design." };
  const before = structuredClone(failure);
  assert.throws(() => concernDisposition(failure), (e: unknown) => e instanceof CorrectableToolInput
    && e.details.assessmentSaved === false && e.details.noAutomaticQuestion === true);
  assert.deepEqual(failure, before);
  const question = "Does the cited source instead apply to observational studies?";
  const result = concernDisposition({ ...failure, question });
  assert.equal(result.question, question); assert.equal(result.concernPolicy, CONCERN_POLICY);
  assert.equal(result.concernDisposition, "question");
});

test("exclusive input copies exactly one model-authored question or no-question explanation", () => {
  for (const kind of ["question", "no_question"]) {
    const input = { concern: { kind, text: kind === "question" ? "Should 27 be corrected to 17?" : "The differing detail is ancillary." }, reason: "Model reason" };
    const before = structuredClone(input), decoded = decodeConcern(input);
    const result = concernDisposition({ ...decoded, verdict: "contradicted" }, EXCLUSIVE_POLICY);
    assert.deepEqual(input, before); assert.deepEqual(result.concernInput, input.concern);
    assert.equal(result.question, kind === "question" ? input.concern.text : null);
    assert.equal(result.noQuestionReason, kind === "no_question" ? input.concern.text : undefined);
  }
  for (const verdict of ["supported", "partial", "unresolved"]) {
    const result = concernDisposition({ ...decodeConcern({ concern: { kind: "no_question", text: "No substantive concern is proposed." } }), verdict }, EXCLUSIVE_POLICY);
    assert.equal(result.question, null); assert.equal(result.noQuestionReason, "No substantive concern is proposed.");
    assert.equal(result.concernDisposition, "no_question");
  }
});

test("exclusive input cannot represent the captured question plus noQuestionReason collision or discard prose", () => {
  const concern = { kind: "question", text: "Should the item count be corrected?" };
  for (const bad of [{ concern, question: concern.text }, { concern, noQuestionReason: "A definite factual error." },
    { concern: { ...concern, noQuestionReason: "Additional prose" } }, { concern: { kind: "both", text: "Ambiguous choice" } },
    { concern: { kind: "no_question", text: "" } }]) assert.throws(() => decodeConcern(bad), ReviewError);
  const record = { ...decodeConcern({ concern }), verdict: "contradicted" };
  assert.throws(() => concernDisposition({ ...record, question: "Changed by host" }, EXCLUSIVE_POLICY), /choice changed/);
  assert.throws(() => concernDisposition({ ...record, noQuestionReason: "Silently dropped?" }, EXCLUSIVE_POLICY), /choice changed/);
  // A question resting on a model-resolved meaning is kept as a question; the meaning label travels with it.
  const labelled = { ...record, meaningPolicy: "claim-meaning-reviewer-1", meaningReview: { status: "model_resolved" } };
  assert.equal(concernDisposition(labelled, EXCLUSIVE_POLICY).concernDisposition, "question");
  assert.equal(concernDisposition(labelled, EXCLUSIVE_POLICY).question, concern.text);
});

test("no-concern comparisons remain valid without a quota or generated question", () => {
  for (const verdict of ["supported", "partial", "unresolved"]) {
    const result = concernDisposition({ verdict, question: null });
    assert.equal(result.question, null); assert.equal(result.concernDisposition, "no_question");
  }
  const result = concernDisposition({ verdict: "contradicted", question: null,
    noQuestionReason: "The differing detail is ancillary and is not part of the manuscript's asserted use." });
  assert.equal(result.concernDisposition, "no_concern_declared"); assert.equal(result.question, null);
  for (const fields of [{ question: " " }, { question: null, noQuestionReason: " " },
    { question: "Specific question?", noQuestionReason: "Inconsistent choice" }])
    assert.throws(() => concernDisposition({ verdict: "contradicted", ...fields }), CorrectableToolInput);
});

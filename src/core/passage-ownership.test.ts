import assert from "node:assert/strict";
import {test} from "node:test";
import {passageStart, passageOpenUnit, passageTool, passageUserAction} from "./passage-review.ts";
import {CITATION_OWNERSHIP} from "./passage-ownership.ts";
import {METHODOLOGY_PROFILES} from "./methodology-profiles.ts";
import {CorrectableToolInput} from "./errors.ts";

// No live model, benchmark names, answer key, citation verifier or external network.
const doc = {sha256: "ownership-control", segments: [{segment_id: "p", kind: "paragraph", locator: "p1",
  text: "We call publication [1] a reporting guide, then deny it is reporting guidance. We also claim our own interview study [1] measured treatment efficacy, although we measured experience only."}]};
function fixture(focus = "prose", historical = false) {
  const started = passageStart(doc, null, "job", "passage_scan", null, null, "", focus);
  if (historical) delete started.jobs[0].citationOwnershipPolicy;
  const opened = passageOpenUnit(doc, started, "job", started.units[0].id, "en");
  let state = opened.state;
  const tool = (name: string, params = {}) => {
    const r = passageTool(doc, state, opened.attemptId, name, params, "en"); state = r.state; return r;
  };
  const id = tool("read_segment").result.selections[0].selectionId;
  if (focus !== "prose") tool("save_method_reconstruction", {relevance: "applicable", explanation: "Two distinct concerns in one passage.",
    facts: [{role: "scope", summary: "Experience, not efficacy, was measured.", selectionIds: [id]}], scopeLimits: [], coverageGaps: []});
  const candidate = (domain: string) => ({kind: "inconsistency", concernDomain: domain, targetSelectionId: id, title: "Source-grounded concern",
    question: "Which account applies?", reason: "The two descriptions differ.", impact: "Interpretation", authorAnswer: "No different scope is stated.",
    evidenceSelectionIds: [id], support: "explicit_textual_difference", authorAnswerStatus: "does_not_answer",
    ...(focus !== "prose" ? {criterionId: "consistency", methodConsequence: "Interpretation of the design.", methodEvidenceSelectionIds: [id], counterEvidenceSelectionIds: []} : {})});
  return {opened, tool, candidate, state: () => state};
}

test("new prose and every methodology focus freeze citation ownership and withhold citation-only questions", () => {
  for (const focus of ["prose", ...Object.keys(METHODOLOGY_PROFILES)]) {
    const f = fixture(focus);
    assert.equal(f.state().jobs[0].citationOwnershipPolicy, CITATION_OWNERSHIP);
    assert.equal(f.state().attempts[0].citationOwnershipPolicy, CITATION_OWNERSHIP);
    assert.equal(f.opened.packet.citationOwnershipPolicy.version, CITATION_OWNERSHIP);
    const schema = f.opened.contract.tools.find((t: any) => t.name === "save_candidate").parameters;
    assert.ok(schema.required.includes("concernDomain"));
    assert.match(f.opened.contract.system, /SAME cited publication/);
    const result = f.tool("save_candidate", f.candidate("citation_only")).result;
    assert.equal(result.publishedQuestion, false);
    assert.equal(result.ownership.owner, "citation_review");
    assert.equal(result.ownership.semanticClassificationVerified, false);
    assert.ok(result.publicationReview.holds.includes("citation_review_owned"));
    assert.equal(f.state().candidates.length, 0); assert.equal(f.state().observations.length, 1);
    assert.equal(f.state().observations[0].target.quote, doc.segments[0].text);
    assert.equal(f.tool("finish_segment").done, true);
    assert.equal(f.state().jobs.length, 1); // Routing cannot launch or approve another module.
  }
});

test("mentioning a citation does not withhold an explicitly study-owned concern; unknown ownership stays an observation", () => {
  for (const focus of ["prose", "qualitative-study"]) {
    const study = fixture(focus); study.tool("save_candidate", study.candidate("study_or_argument"));
    assert.equal(study.state().candidates.length, 1); assert.equal(study.state().observations.length, 0);
    assert.equal(study.state().candidates[0].ownership.owner, "section_review");
    const uncertain = fixture(focus); uncertain.tool("save_candidate", uncertain.candidate("uncertain"));
    assert.equal(uncertain.state().candidates.length, 0);
    assert.ok(uncertain.state().observations[0].publicationReview.holds.includes("review_ownership_uncertain"));
  }
});

test("citation-owned source grounds cannot suppress a distinct study concern in the same passage", () => {
  const f = fixture("qualitative-study");
  f.tool("save_candidate", f.candidate("citation_only"));
  f.tool("save_candidate", {...f.candidate("study_or_argument"), title: "The study's own unmeasured efficacy claim"});
  assert.equal(f.state().observations.length, 1); assert.equal(f.state().candidates.length, 1);
  assert.deepEqual(f.state().candidates[0].publicationReview.holds, []);
  // Repeating study grounds still hits the ordinary recurrence gate, irrespective of title.
  f.tool("save_candidate", {...f.candidate("study_or_argument"), title: "Same study concern rephrased"});
  assert.equal(f.state().candidates.length, 1);
  assert.deepEqual(f.state().observations[1].publicationReview.possibleDuplicateOf, ["P1"]);
});

test("ownership cannot default or accept arbitrary values; invalid submissions save no candidate or changed reconstruction", () => {
  for (const focus of ["prose", "quantitative"]) {
    const f = fixture(focus), before = structuredClone(f.state()), missing: any = f.candidate("study_or_argument");
    delete missing.concernDomain;
    assert.throws(() => f.tool("save_candidate", missing), (e: unknown) => e instanceof CorrectableToolInput
      && Array.isArray(e.details.requiredFields) && e.details.requiredFields.join() === "concernDomain" && e.details.candidateSaved === false);
    assert.throws(() => f.tool("save_candidate", f.candidate("both_or_whatever")), /Unknown tool value/);
    assert.deepEqual(f.state(), before);
    f.tool("save_candidate", f.candidate("citation_only"));
    const held = structuredClone(f.state());
    const promoted = passageUserAction(doc, held, "promote", "O1", 1, "My explicit judgment, not an automatic finding.", null, "Reviewer question?", "Reviewer title");
    assert.equal(promoted.candidates[0].actor, "reviewer");
    assert.equal(promoted.candidates[0].publicationBasis, "reviewer_override");
    assert.equal(promoted.candidates[0].ownership.owner, "citation_review");
    assert.deepEqual(promoted.observations, held.observations);
  }
});

test("historical jobs retain their original schema and results, and unknown or changed frozen ownership fails closed", () => {
  const old = fixture("prose", true), legacy: any = old.candidate("citation_only"); delete legacy.concernDomain;
  assert.equal(old.opened.packet.citationOwnershipPolicy, undefined);
  old.tool("save_candidate", legacy);
  assert.equal(old.state().candidates.length, 1); assert.equal(old.state().candidates[0].ownership, undefined);
  const f = fixture(); delete f.state().attempts[0].citationOwnershipPolicy;
  assert.throws(() => f.tool("finish_segment"), /ownership policy changed/);
  const start = passageStart(doc, null, "job", "passage_scan"); start.jobs[0].citationOwnershipPolicy = "future-unimplemented-policy";
  assert.throws(() => passageOpenUnit(doc, start, "job", start.units[0].id), /Unknown section citation ownership policy/);
});

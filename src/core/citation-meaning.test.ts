/** Public synthetic logical controls, including the p109 scope-strengthening submission. */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as c from "./reference-components.ts";
import * as meaning from "./citation-meaning.ts";
import { agentStart, agentTask, agentTool, agentMeaningDecision, agentDecide } from "./reference-agent.ts";
import { referenceStart } from "./reference-review.ts";
import { CONCERN_POLICY, EXCLUSIVE_POLICY } from "./citation-concern.ts";
import { CorrectableToolInput, ReviewError } from "./errors.ts";
type Obj = Record<string, any>;
const claim = "PRISMA 2020 is not an appropriate instrument for that assessment [1].";
const definitions: Record<string, string> = {
  pending: "The candidate purposes are reporting completeness or methodological quality. The purpose is not selected. That assessment means the purpose eventually selected, not both purposes.",
  reporting: "Here that assessment means assessing reporting completeness only, not methodological quality.",
  methodology: "Here that assessment means assessing methodological quality only, not reporting completeness.",
  both: "Here the claim explicitly applies to both reporting completeness and methodological quality, separately.",
};
function fixture(definition = "pending", ambiguous = true, exclusive = false) {
  const document = { sha256: "synthetic-meaning-" + definition, segments: [
    { segment_id: "d", locator: "d", kind: "paragraph", text: definitions[definition] },
    { segment_id: "p", locator: "p", kind: "paragraph", text: claim },
    { segment_id: "h", locator: "h", kind: "heading", text: "References" },
    { segment_id: "r", locator: "r", kind: "paragraph", text: "[1] Page MJ. PRISMA 2020. BMJ. 2021;372:n71." },
  ] };
  const link = { id: "l", claim: { blockId: "p", quote: claim }, referenceIds: ["ref-0001"], version: 1, priority: "normal", reason: "Synthetic control" };
  let state = agentStart(document, null, "j", referenceStart(document).entries, null, null, "", exclusive ? EXCLUSIVE_POLICY : CONCERN_POLICY);
  Object.assign(state.jobs[0], { links: [link], prepared: ["l"], indexFinished: true, bindings: { "ref-0001": { candidateId: "candidate", status: "machine_match" } } });
  state.sources = [{ id: "s", candidateId: "candidate", referenceId: "ref-0001", kind: "fulltext", blocks: [
    { id: "s1", locator: "s1", text: "PRISMA 2020 should not be used to assess the conduct or methodological quality of systematic reviews; other tools exist for this purpose." },
    { id: "s2", locator: "s2", text: "The PRISMA 2020 statement provides updated reporting guidance for systematic reviews." },
  ] }];
  const task = agentTask(document, state, "j", "assess", "l", "en"); let artifact = task.artifact;
  const tool = (name: string, params: Obj): Obj => {
    const r: any = agentTool(document, state, artifact, name, params); state = r.state; artifact = r.artifact; return r.result;
  };
  const sid = task.packet.componentAccounting.claimSelections[0].selectionId;
  tool("register_reference_components", { dimensions: Object.keys(c.DIMENSIONS).map(kind => ({ kind,
    status: kind === "assertion" ? ambiguous ? "uncertain" : "present" : "not_stated", selectionId: kind === "assertion" ? sid : null,
    uncertaintyBasis: kind === "assertion" && ambiguous ? "manuscript_ambiguity" : null, reason: "Manuscript-only inventory" })) });
  const ms = tool("read_citation_context", { ids: ["d", "p"] }).blocks[0].evidenceOptions[0].selectionId;
  const source = tool("read_reference", { sourceId: "s", ids: ["s1", "s2"] }).blocks.map((b: Obj) => ({ selectionId: b.evidenceOptions[0].selectionId }));
  const id = artifact.componentPlan.dimensions[0].id;
  const params: Obj = { reason: "Conditional source comparison", limits: "Meaning and entailment are model judgments", question: null, questionBasis: [], components: [{
    componentId: id, verdict: "unresolved", reason: "The eventual purpose is unknown; support depends on which purpose is selected.", evidence: source,
    interpretation: null, resolution: null, manuscriptEvidence: ambiguous ? [{ selectionId: ms }] : [],
    meaning: ambiguous ? { status: "alternatives_remain", alternatives: ["Reporting completeness", "Methodological quality"] } : null,
  }] };
  const finish = () => { tool("save_reference_assessment", params); state.jobs[0].status = "complete"; return state; };
  return { document, link, task, tool, params, id, finish, get state() { return state; }, get artifact() { return artifact; } };
}
const correctable = (e: unknown) => e instanceof CorrectableToolInput && e.details.freshRetryAllowed === false && e.details.planUnchanged === true;

test("undecided meanings stay unresolved; conditional source evidence is retained without a citation objection", () => {
  const f = fixture(), a = f.finish().jobs[0].assessments[0];
  assert.equal(a.verdict, "unresolved"); assert.equal(a.question, null); assert.equal(a.components[0].evidence.length, 2);
  assert.equal(a.components[0].meaning.status, "alternatives_remain"); assert.equal(a.meaningReview.status, "not_required");
});
test("captured p110 wrong both_explicit label does not certify meaning, promote abstention or create a question", () => {
  const f = fixture(), row = f.params.components[0]; row.meaning.status = "both_explicit";
  const before = structuredClone(f.state);
  assert.throws(() => f.tool("save_reference_assessment", f.params), correctable);
  assert.deepEqual(f.state, before, "Missing explicit-meaning fields are not automatically invented");
  // The model can still misclassify a listed choice. The core cannot semantically certify the
  // label: keep the model's contradictory declaration attributable and reviewer-owned, not a finding.
  row.interpretation = "The claim refers to whichever purpose is eventually selected, not both collectively.";
  row.resolution = "Actual manuscript context explicitly states that no purpose has been selected.";
  const a = f.finish().jobs[0].assessments[0];
  assert.equal(a.verdict, "unresolved"); assert.equal(a.question, null); assert.equal(a.proposedQuestion, null);
  assert.equal(a.components[0].meaning.status, "both_explicit"); assert.equal(a.meaningReview.status, "pending");
  assert.equal(a.meaningReview.questionHeld, false); assert.deepEqual(f.state.meaningDecisions ?? [], []);
  assert.deepEqual(f.state.decisions, []);
});

test("exclusive question text remains held for an unconfirmed model meaning without generating a second interpretation", () => {
  const f = fixture("both", true, true), row = f.params.components[0];
  Object.assign(row, { verdict: "partial", interpretation: definitions.both, resolution: "Actual manuscript context explicitly asserts both purposes.",
    meaning: { status: "both_explicit", alternatives: ["Reporting completeness", "Methodological quality"] } });
  const { question, ...rest } = f.params, text = "Does the stated purpose match the actual source scope?";
  f.tool("save_reference_assessment", { ...rest, questionBasis: [f.id], concern: { kind: "question", text } });
  const a = f.state.jobs[0].assessments[0];
  assert.equal(a.question, null); assert.equal(a.proposedQuestion, text); assert.equal(a.meaningReview.questionHeld, true);
  assert.equal(a.concernPolicy, EXCLUSIVE_POLICY); assert.deepEqual(a.concernInput, { kind: "question", text });
  assert.deepEqual(f.state.meaningDecisions ?? [], []); assert.deepEqual(f.state.decisions, []);
  f.state.jobs[0].status = "complete";
  const confirmed = agentMeaningDecision(f.document, f.state, "j", a.id, a.meaningReview.assessmentHash, "confirm", "I checked the exact definition.");
  assert.equal(confirmed.jobs[0].assessments[0].question, text); assert.deepEqual(confirmed.decisions, []);
});
test("captured p109 partial plus universal-scope rationale cannot resolve declared alternatives", () => {
  const f = fixture(), row = f.params.components[0];
  row.verdict = "partial"; f.params.question = "Does this mean both purposes?"; f.params.questionBasis = [f.id];
  assert.throws(() => c.derive(f.artifact, f.link, f.params), e => correctable(e) && /Unsettled manuscript meaning/.test((e as Error).message),
    "The first rejection explains abstention, not an invitation to add a resolution rationale");
  Object.assign(row, { verdict: "partial", interpretation: "Whichever purpose is selected, effectively covering both alternatives.",
    resolution: "An undecided purpose therefore makes the claim a universal negative over both alternatives." });
  f.params.question = "Does this mean both purposes?"; f.params.questionBasis = [f.id];
  assert.throws(() => c.derive(f.artifact, f.link, f.params), correctable);
  assert.equal(f.state.jobs[0].assessments.length, 0);
  // A falsely declared settled meaning is not semantically certified, but still cannot publish the objection.
  row.meaning.status = "both_explicit";
  const a = f.finish().jobs[0].assessments[0];
  assert.equal(a.question, null); assert.equal(a.proposedQuestion, f.params.question);
  assert.equal(a.meaningReview.status, "pending"); assert.equal(a.concernDisposition, "meaning_confirmation_required");
  assert.throws(() => agentDecide(f.document, f.state, "j", a.id, "adopt", "Bypass hold"), /Confirm the proposed/);
});
for (const definition of ["reporting", "methodology", "both"]) test(`explicit ${definition} meaning retains a conditional judgment and reviewer ownership`, () => {
  const f = fixture(definition), row = f.params.components[0];
  Object.assign(row, { verdict: definition === "methodology" ? "supported" : "partial", interpretation: definitions[definition], resolution: "Read the explicit local definition, then compared the actual source separately.",
    meaning: { status: definition === "both" ? "both_explicit" : "single_explicit", alternatives: definition === "both" ? ["Reporting completeness", "Methodological quality"] : [definitions[definition]] } });
  if (definition !== "methodology") { f.params.question = "Is the stated purpose consistent with the source?"; f.params.questionBasis = [f.id]; }
  const s = f.finish(), a = s.jobs[0].assessments[0], before = structuredClone(s);
  assert.equal(a.question, null); assert.equal(a.meaningReview.status, "pending");
  const confirmed = agentMeaningDecision(f.document, s, "j", a.id, a.meaningReview.assessmentHash, "confirm", "I checked the local definition.");
  const result = confirmed.jobs[0].assessments[0];
  assert.equal(result.question, f.params.question); assert.equal(result.meaningReview.status, "confirmed");
  assert.deepEqual(result.components, a.components); assert.deepEqual(confirmed.decisions, []); assert.deepEqual(s, before);
  const adopted = f.params.question === null ? confirmed : agentDecide(f.document, confirmed, "j", a.id, "adopt", "Explicit separate human adoption.");
  const rejected = agentMeaningDecision(f.document, adopted, "j", a.id, a.meaningReview.assessmentHash, "reject", "On reflection the interpretation overstates the manuscript.");
  assert.equal(rejected.jobs[0].assessments[0].question, null); assert.equal(rejected.meaningDecisions.length, 2);
  if (f.params.question !== null) assert.throws(() => agentDecide(f.document, rejected, "j", a.id, "adopt", "Old adoption cannot bypass rejection."), /Confirm the proposed/);
});
test("clear supported/partial/contradicted meanings and genuine mixed support are not forced into ambiguity", () => {
  for (const verdict of ["supported", "partial", "contradicted"]) {
    const f = fixture("both", false), row = f.params.components[0]; row.verdict = verdict;
    if (verdict !== "supported") { f.params.question = "Does the explicit claim match this source?"; f.params.questionBasis = [f.id]; }
    const a = f.finish().jobs[0].assessments[0];
    assert.equal(a.verdict, verdict); assert.equal(a.question, f.params.question); assert.equal(a.meaningReview.status, "not_required");
  }
});
test("meaning decisions cannot hide forged evidence, change assessment identity or become model tools", () => {
  const f = fixture(), row = f.params.components[0]; row.evidence = [{ selectionId: "forged" }]; row.meaning = null;
  assert.throws(() => c.derive(f.artifact, f.link, f.params), e => e instanceof ReviewError && !(e instanceof CorrectableToolInput));
  assert.ok(!f.task.contract.tools.some((t: Obj) => /meaning_decision/.test(t.name)));
  const g = fixture("methodology"), r = g.params.components[0];
  Object.assign(r, { verdict: "supported", interpretation: definitions.methodology, resolution: "Explicit manuscript definition.", meaning: { status: "single_explicit", alternatives: [definitions.methodology] } });
  const s = g.finish(), a = s.jobs[0].assessments[0];
  for (const [hash, status, reason] of [["wrong", "confirm", "Reason"], [a.meaningReview.assessmentHash, "auto", "Reason"], [a.meaningReview.assessmentHash, "confirm", " "]])
    assert.throws(() => agentMeaningDecision(g.document, s, "j", a.id, hash, status, reason), ReviewError);
  const changed = structuredClone(s); changed.jobs[0].assessments[0].components[0].interpretation = "Tampered";
  assert.throws(() => agentMeaningDecision(g.document, changed, "j", a.id, a.meaningReview.assessmentHash, "confirm", "Reason"), /unchanged/);
  const altered = structuredClone(s); altered.jobs[0].assessments[0].meaningReview.requiredComponentIds = ["foreign"];
  assert.throws(() => agentMeaningDecision(g.document, altered, "j", a.id, a.meaningReview.assessmentHash, "confirm", "Reason"), /unchanged/);
  const stale = structuredClone(s); stale.sources[0].blocks[0].text += " Changed source.";
  assert.throws(() => agentMeaningDecision(g.document, stale, "j", a.id, a.meaningReview.assessmentHash, "confirm", "Reason"), /Source binding changed/);
  const active = structuredClone(s); active.jobs[0].status = "running";
  assert.throws(() => agentMeaningDecision(g.document, active, "j", a.id, a.meaningReview.assessmentHash, "confirm", "Reason"), /active citation task/);
  assert.equal(meaning.fingerprint(a), a.meaningReview.assessmentHash);
});

test("an independent clear contradiction remains eligible while another component has unsettled meaning", () => {
  const f = fixture(), artifact = structuredClone(f.artifact);
  const d = artifact.componentPlan.dimensions.find((d: Obj) => d.kind === "quantity");
  Object.assign(d, { status: "present", uncertaintyBasis: null });
  const params = structuredClone(f.params);
  params.components.push({ componentId: d.id, verdict: "contradicted", reason: "An independently stated quantity differs from the actual source.",
    evidence: params.components[0].evidence, meaning: null, interpretation: null, resolution: null, manuscriptEvidence: [] });
  params.question = "Does the independently stated quantity match the source?"; params.questionBasis = [d.id];
  const a = c.derive(artifact, f.link, params);
  assert.equal(a.question, params.question); assert.equal(a.verdict, "contradicted"); assert.equal(a.meaningReview.questionHeld, false);
  params.questionBasis.push(f.id); assert.throws(() => c.derive(artifact, f.link, params), correctable);
});

test("meaning alternatives and question dependencies are bounded, explicit and cannot be borrowed", () => {
  for (const bad of [null, {}, { status: "unknown", alternatives: [] }, { status: "single_explicit", alternatives: [] },
    { status: "both_explicit", alternatives: ["One"] }, { status: "alternatives_remain", alternatives: ["Same", "Same"] },
    { status: "insufficient_context", alternatives: [" "] }, { status: "insufficient_context", alternatives: ["a", "b", "c", "d", "e"] }]) {
    const f = fixture(); f.params.components[0].meaning = bad;
    assert.throws(() => c.derive(f.artifact, f.link, f.params), correctable);
  }
  for (const bad of [undefined, ["foreign"], ["id", "id"], [1]]) {
    const f = fixture(); f.params.questionBasis = bad;
    assert.throws(() => c.derive(f.artifact, f.link, f.params), correctable);
  }
});

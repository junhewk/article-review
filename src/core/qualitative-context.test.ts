import assert from "node:assert/strict";
import {test} from "node:test";
import {qualitativeContext, QUALITATIVE_CONTEXT} from "./qualitative-context.ts";
import {passageStart, passageOpenUnit, passageTool, passageFinish} from "./passage-review.ts";
import {cpSlice} from "./compat/text.ts";
import {CorrectableToolInput, ReviewError} from "./errors.ts";

type Obj = Record<string, any>;
const doc = {sha256: "synthetic-context", segments: [
  {segment_id: "h1", kind: "heading", locator: "h1", text: "Procedures"},
  {segment_id: "a", kind: "paragraph", locator: "p1", text: "Two analysts interpreted diary entries in Spanish. 🧭"},
  {segment_id: "h2", kind: "heading", locator: "h2", text: "Accounts"},
  {segment_id: "b", kind: "paragraph", locator: "p2", text: "The same diary entries were interpreted by one analyst in French."},
]};
const unit = {spans: [{blockId: "b", start: 0, end: doc.segments[3].text.length}]};
function prior(blockId = "a", start = 0, end = 48): Obj {
  const b = doc.segments.find(s => s.segment_id === blockId)!;
  const q = {selectionId: "old-handle", blockId, start, end, quote: cpSlice(b.text, start, end)};
  return {jobId: "job", mode: "scan", status: "complete", read: [q],
    reconstruction: {facts: [{summary: "DO NOT TRANSFER THIS MODEL JUDGMENT", evidence: [q]}]}};
}

test("qualitative context transfers only exact original ranges with same-job completed read provenance", () => {
  const good = prior();
  const bad = [
    {...prior(), status: "running"}, {...prior(), jobId: "foreign"}, {...prior(), mode: "reconsider"},
    {...prior(), read: []},
    {...prior(), reconstruction: {facts: [{evidence: [{...good.read[0], quote: "fabricated"}]}]}},
    {...prior(), reconstruction: {facts: [{evidence: [{...good.read[0], end: 9999}]}]}},
  ];
  assert.deepEqual(qualitativeContext(doc, bad, "job", unit).spans, []);
  const c = qualitativeContext(doc, [...bad, good, good], "job", unit);
  assert.deepEqual(c.spans, [{blockId: "a", start: 0, end: 48}]);
  assert.equal(c.characters, 48); assert.deepEqual(c.omitted, []);
  assert.doesNotMatch(JSON.stringify(c), /DO NOT TRANSFER|old-handle/);
  assert.deepEqual(qualitativeContext(doc, [prior("b", 0, 30)], "job", unit).spans, []);
  assert.deepEqual(qualitativeContext(doc, [prior("a", 0, 30)], "job", {spans: [{blockId: "a", start: 10, end: 20}]}).spans,
    [{blockId: "a", start: 0, end: 10}, {blockId: "a", start: 20, end: 30}]);
});

test("context unions overlapping ranges and freezes deterministic source order and explicit bounded omissions", () => {
  const long = "🧭".repeat(7000), d = {segments: Array.from({length: 14}, (_, i) => ({segment_id: `b${i}`, text: i === 0 ? long : "abc"}))};
  const attempts = d.segments.map(b => {
    const q = {selectionId: b.segment_id, blockId: b.segment_id, start: 0, end: [...b.text].length, quote: b.text};
    return {jobId: "j", mode: "scan", status: "complete", read: [q], reconstruction: {facts: [{evidence: [q, q]}]}};
  });
  const c = qualitativeContext(d, attempts.reverse(), "j", {spans: []});
  assert.equal(c.characters, QUALITATIVE_CONTEXT.maxCharacters);
  assert.deepEqual(c.spans, [{blockId: "b0", start: 0, end: 6000}]);
  assert.equal(c.omitted.length, 14); assert.deepEqual(c.omitted[0], {blockId: "b0", start: 6000, end: 7000});
  const small = {...d, segments: d.segments.map(b => ({...b, text: "abc"}))};
  const shortAttempts = attempts.map(a => ({...a, read: a.read.map((q: Obj) => ({...q, end: 3, quote: "abc"})),
    reconstruction: {facts: [{evidence: a.read.map((q: Obj) => ({...q, end: 3, quote: "abc"}))}]}}));
  const s = qualitativeContext(small, shortAttempts, "j", {spans: []});
  assert.equal(s.spans.length, QUALITATIVE_CONTEXT.maxPassages); assert.equal(s.omitted.length, 2);
  assert.deepEqual(qualitativeContext(doc, [prior("a", 0, 30), prior("a", 20, 48)], "job", unit).spans,
    [{blockId: "a", start: 0, end: 48}]);
});

test("new qualitative jobs lock their guide and source context; historical jobs retain original behavior", () => {
  let s = passageStart(doc, null, "job", "passage_scan", null, null, "", "qualitative-study");
  assert.deepEqual(s.jobs[0].qualitativePolicy, QUALITATIVE_CONTEXT);
  const first = passageOpenUnit(doc, s, "job", s.units[0].id, "en"); s = first.state;
  assert.equal(first.contract.skill.name, "qualitative-review");
  assert.match(first.contract.skill.content, /Single-author coding can be legitimate/);
  assert.match(first.contract.skill.content, /Missing detail belongs to reporting_gap/);
  assert.match(first.contract.system, /packaged qualitative-review/);
  assert.deepEqual(s.attempts[0].read, []); // frozen context is not reading credit
  let r = passageTool(doc, s, first.attemptId, "read_segment", {}, "en"); s = r.state;
  const oldId = r.result.selections[0].selectionId;
  r = passageTool(doc, s, first.attemptId, "save_method_reconstruction", {relevance: "applicable", explanation: "Procedure description.",
    facts: [{role: "analysis", summary: "DO NOT TRANSFER", selectionIds: [oldId]}], scopeLimits: [], coverageGaps: []}, "en");
  s = passageTool(doc, r.state, first.attemptId, "finish_segment", {}, "en").state;
  const second = passageOpenUnit(doc, s, "job", s.units[1].id, "ko");
  assert.equal(second.contract.skill.name, "qualitative-review");
  assert.match(second.contract.skill.content, /interpretation in Korean/);
  assert.doesNotMatch(JSON.stringify(second.packet), /DO NOT TRANSFER|old-handle/);
  assert.deepEqual(second.state.attempts[1].read, []);
  r = passageTool(doc, second.state, second.attemptId, "read_segment", {}, "en");
  const q = r.result.methodContext.selections[0];
  assert.equal(q.quote, doc.segments[1].text); assert.notEqual(q.selectionId, oldId);
  assert.equal(q.bindingId, undefined);
  assert.deepEqual(passageTool(doc, r.state, second.attemptId, "read_segment", {}, "en").result.methodContext.selections[0], q);
  assert.throws(() => passageTool(doc, r.state, second.attemptId, "save_method_reconstruction", {relevance: "applicable", explanation: "x",
    facts: [{role: "analysis", summary: "x", selectionIds: [oldId]}], scopeLimits: [], coverageGaps: []}), /actually read/);
  const targetId = r.result.selections[0].selectionId;
  const grounded = passageTool(doc, r.state, second.attemptId, "save_method_reconstruction", {relevance: "applicable", explanation: "Compare the same diary corpus.",
    facts: [{role: "analysis", summary: "Reported analyst roles and source language differ.", selectionIds: [targetId, q.selectionId]}], scopeLimits: [], coverageGaps: []}, "en");
  const candidate = {concernDomain: "study_or_argument", kind: "inconsistency", targetSelectionId: targetId, title: "Analytic provenance", question: "Which analyst and language account applies to this corpus?",
    reason: "The two descriptions concern the same entries.", impact: "Procedural interpretation", authorAnswer: "No distinct corpus or phase is specified.",
    evidenceSelectionIds: [targetId, q.selectionId], support: "explicit_textual_difference", authorAnswerStatus: "does_not_answer", criterionId: "analysis",
    methodConsequence: "The reported provenance is unclear.", methodEvidenceSelectionIds: [targetId, q.selectionId], counterEvidenceSelectionIds: []};
  assert.throws(() => passageTool(doc, grounded.state, second.attemptId, "save_candidate", {...candidate, targetSelectionId: q.selectionId}, "en"), /inside the assigned/);
  const saved = passageTool(doc, grounded.state, second.attemptId, "save_candidate", candidate, "en");
  assert.equal(saved.state.candidates.length, 1);
  assert.deepEqual(saved.state.candidates[0].methodEvidence.map((e: Obj) => e.quote), [doc.segments[3].text, doc.segments[1].text]);
  const done = passageTool(doc, saved.state, second.attemptId, "finish_segment", {}, "en");
  assert.equal(done.done, true);
  const completed = passageFinish(doc, done.state, "job", "complete");
  const reconsider = passageStart(doc, completed, "manual", "passage_reconsider", "P1", 1, "Reviewer requests a fixed-issue reconsideration.");
  assert.equal(reconsider.jobs.at(-1).qualitativePolicy, undefined);
  const fixed = passageOpenUnit(doc, reconsider, "manual", saved.state.candidates[0].unitId, "en");
  assert.equal(fixed.contract.skill.name, "methodology-review");
  assert.equal(fixed.packet.methodContext, undefined);
  const old = passageStart(doc, null, "old", "passage_scan", null, null, "", "qualitative-study");
  delete old.jobs[0].qualitativePolicy;
  delete old.jobs[0].qualitativeGapCorrection;
  const legacy = passageOpenUnit(doc, old, "old", old.units[0].id, "en");
  assert.equal(legacy.contract.skill.name, "methodology-review"); assert.equal(legacy.packet.methodContext, undefined);
  assert.equal(passageTool(doc, legacy.state, legacy.attemptId, "read_segment", {}).result.methodContext, undefined);
  for (const policy of [{...QUALITATIVE_CONTEXT, maxCharacters: 99999}, {...QUALITATIVE_CONTEXT, version: "unknown"}]) {
    const bad = structuredClone(old); bad.jobs[0].qualitativePolicy = policy;
    assert.throws(() => passageOpenUnit(doc, bad, "old", bad.units[0].id), /Unknown qualitative/);
  }
});

test("only known context omissions get bounded gap-input correction, never inferred reading or accepted partial facts", () => {
  const long = {...doc, sha256: "long-context", segments: doc.segments.map(b => b.segment_id === "a" ? {...b, text: "Ω".repeat(6100)} : b)};
  for (const historical of [false, true]) {
    let s = passageStart(long, null, "job", "passage_scan", null, null, "", "qualitative-study");
    if (historical) delete s.jobs[0].qualitativeGapCorrection;
    for (const unit of s.units.slice(0, 2)) {
      const opened = passageOpenUnit(long, s, "job", unit.id, "en");
      let r = passageTool(long, opened.state, opened.attemptId, "read_segment", {}, "en");
      r = passageTool(long, r.state, opened.attemptId, "save_method_reconstruction", {relevance: "applicable", explanation: "Source description.",
        facts: [{role: "processing", summary: "Read source.", selectionIds: r.state.attempts.at(-1).read.map((q: Obj) => q.selectionId)}], scopeLimits: [], coverageGaps: []}, "en");
      s = passageTool(long, r.state, opened.attemptId, "finish_segment", {}, "en").state;
    }
    const opened = passageOpenUnit(long, s, "job", s.units[2].id, "en");
    const read = passageTool(long, opened.state, opened.attemptId, "read_segment", {}, "en"), before = structuredClone(read.state);
    assert.deepEqual(read.result.methodContext.omitted, [{blockId: "a", start: 6000, end: 6100}]);
    const input = {relevance: "applicable", explanation: "Assigned description.", facts: [{role: "analysis", summary: "Assigned claim.",
      selectionIds: [read.result.selections[0].selectionId]}], scopeLimits: [], coverageGaps: [{blockIds: ["a"], detail: "Context truncated."}]};
    assert.throws(() => passageTool(long, read.state, opened.attemptId, "save_method_reconstruction", input, "en"), (e: unknown) =>
      historical ? e instanceof ReviewError && !(e instanceof CorrectableToolInput)
        : e instanceof CorrectableToolInput && e.details.reconstructionSaved === false && e.details.noAutomaticCorrection === true
          && e.details.noNewReadCredit === true && e.details.contextOmissionsUnchanged === true);
    assert.deepEqual(read.state, before);
    assert.equal(read.state.attempts.at(-1).reconstruction, undefined);
    for (const ids of [["unknown"], ["a", "a"]]) assert.throws(() => passageTool(long, read.state, opened.attemptId,
      "save_method_reconstruction", {...input, coverageGaps: [{blockIds: ids, detail: "Invalid."}]}, "en"),
    (e: unknown) => e instanceof ReviewError && !(e instanceof CorrectableToolInput));
    const repaired = passageTool(long, read.state, opened.attemptId, "save_method_reconstruction",
      {...input, coverageGaps: [], scopeLimits: ["Original source context was truncated; omitted characters are not read."]}, "en");
    assert.deepEqual(repaired.state.attempts.at(-1).read, before.attempts.at(-1).read);
    assert.deepEqual(repaired.state.attempts.at(-1).methodContext, before.attempts.at(-1).methodContext);
    assert.equal(repaired.state.attempts.at(-1).reconstruction.facts.length, 1);
  }
});

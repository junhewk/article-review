/** Source-bound disambiguation contracts only; no live model or semantic-certification claim. */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as c from "./reference-components.ts";
import * as context from "./reference-context.ts";
import * as selections from "./reference-selections.ts";
import { agentStart, agentTask, agentTool } from "./reference-agent.ts";
import { referenceStart } from "./reference-review.ts";
import { CONCERN_POLICY } from "./citation-concern.ts";
import { CorrectableToolInput, ReviewError } from "./errors.ts";
import { cpLength } from "./compat/text.ts";
type Obj = Record<string, any>;
const paragraph = (id: string, text: string, kind = "paragraph") => ({ segment_id: id, locator: id, kind, text });
const document = { sha256: "synthetic-context", segments: [
  paragraph("title", "Synthetic example", "heading"), paragraph("definition", "Here the intervention means painted road markings. 😀"),
  paragraph("claim", "Its use helps navigation [1]."), paragraph("limit", "This statement is limited to the setting studied."),
  paragraph("refs", "References", "heading"), paragraph("r1", "[1] Smith J. Road markings. Synthetic Journal. 2020;1:1."),
] };
const job = { id: "j", componentUncertaintyPolicy: c.CONTEXT_UNCERTAINTY };
const link = { id: "l", claim: { blockId: "claim", quote: "Its use helps navigation [1]." }, referenceIds: ["ref-0001"], priority: "normal", reason: "Synthetic citation", version: 1 };

function fixture(read = true, policy = c.CONTEXT_UNCERTAINTY, uncertainAssertion = false) {
  const currentJob = { ...job, componentUncertaintyPolicy: policy };
  const selected = { dimensions: Object.keys(c.DIMENSIONS).map(kind => {
    const status = kind === "assertion" ? uncertainAssertion ? "uncertain" : "present" : kind === "method_conditions" ? "uncertain" : "not_stated";
    return { kind, status, selectionId: status === "not_stated" ? null : c.claimSelections(document, job, link)[0].selectionId,
      uncertaintyBasis: status === "uncertain" ? "manuscript_ambiguity" : null, reason: "The pronoun needs manuscript context, not a guess from the source." };
  }) };
  const artifact: Obj = { jobId: job.id, linkId: link.id, sourceHash: "synthetic-source", stage: "assess", done: false,
    componentUncertaintyPolicy: policy, componentContract: c.componentVersion(currentJob),
    componentPlan: c.freeze(document, currentJob, link, c.resolvePlan(document, currentJob, link, selected)),
    manuscriptContext: context.freeze(document, link), manuscriptContextRead: [],
    sources: [{ id: "source", referenceId: "ref-0001", kind: "fulltext", candidateId: "candidate",
      blocks: [{ id: "p", locator: "p", text: "Painted road markings helped navigation in the studied setting." }] }], read: [["source", "p"]] };
  const copy = read ? artifact : structuredClone(artifact);
  const ctx = context.read(copy, ["definition"]).blocks[0].evidenceOptions[0].selectionId;
  const sid = selections.options(artifact, artifact.sources[0], artifact.sources[0].blocks[0])[0][0].selectionId;
  const params: Obj = { reason: "Compared the manuscript's stated meaning with the read source.", limits: "No claim to know unexpressed author intent.", question: null,
    components: artifact.componentPlan.dimensions.filter((d: Obj) => d.status !== "not_stated").map((d: Obj) => ({
      componentId: d.id, verdict: "supported", reason: "Synthetic component comparison", evidence: [{ selectionId: sid }],
      resolution: d.status === "uncertain" ? "The manuscript explicitly defines the intervention; the cited source was checked separately." : null,
      interpretation: d.status === "uncertain" ? "The intervention is painted road markings." : null,
      manuscriptEvidence: d.status === "uncertain" ? [{ selectionId: ctx }] : [],
    })) };
  return { artifact, params, selected, sid, ctx };
}
const ambiguous = (f: ReturnType<typeof fixture>) => f.params.components[1];
const correction = (e: unknown) => e instanceof CorrectableToolInput && e.details.freshRetryAllowed === false && e.details.planUnchanged === true;

test("manuscript ambiguity can resolve from actual manuscript context and separate cited-source evidence, without changing the plan", () => {
  const f = fixture(), before = structuredClone(f), result = c.derive(f.artifact, link, f.params);
  assert.equal(result.verdict, "supported"); assert.equal(result.question, null);
  assert.equal(result.components[1].interpretation, ambiguous(f).interpretation);
  assert.equal(result.components[1].manuscriptEvidence[0].quote, document.segments[1].text);
  assert.equal(result.components[1].manuscriptEvidence[0].locator, "definition");
  assert.equal(result.components[1].manuscriptEvidence[0].span.end, cpLength(document.segments[1].text));
  assert.equal(result.coverage[0].evidence.length, 1); assert.equal(result.coverage[0].evidence[0].sourceId, "source");
  assert.equal(f.artifact.componentPlan.semanticCompletenessVerified, false); assert.deepEqual(f, before);
});

test("context resolution preserves partial and unresolved judgments rather than forcing supported", () => {
  const f = fixture(); ambiguous(f).verdict = "partial";
  assert.equal(c.derive(f.artifact, link, f.params).verdict, "partial");
  ambiguous(f).verdict = "unresolved"; ambiguous(f).interpretation = null; ambiguous(f).resolution = null; ambiguous(f).evidence = [];
  const result = c.derive(f.artifact, link, f.params);
  assert.equal(result.verdict, "partial"); assert.equal(result.question, null); assert.equal(result.components[1].manuscriptEvidence.length, 1);
});

test("manuscript meaning may be resolved while all source support remains unverified", () => {
  const f = fixture(); f.artifact.sources = []; f.artifact.read = [];
  for (const row of f.params.components) { row.verdict = "unresolved"; row.evidence = []; }
  const saved = c.derive(f.artifact, link, f.params);
  assert.equal(saved.verdict, "unresolved"); assert.equal(saved.question, null);
  assert.equal(saved.components[1].interpretation, ambiguous(f).interpretation);
  assert.equal(saved.components[1].manuscriptEvidence.length, 1);
  assert.deepEqual(saved.coverage[0].evidence, []); assert.equal(saved.coverage[0].verdict, "unresolved");
});

test("an interpretation, resolution and read manuscript grounds are all required; a cited paper cannot supply manuscript meaning", () => {
  for (const [field, value] of [["interpretation", null], ["interpretation", " "], ["interpretation", {}], ["interpretation", "😀".repeat(4001)],
    ["manuscriptEvidence", []], ["resolution", null]] as const) {
    const f = fixture(); ambiguous(f)[field] = value;
    const before = structuredClone(f); assert.throws(() => c.derive(f.artifact, link, f.params), correction); assert.deepEqual(f, before);
  }
  const f = fixture(); ambiguous(f).manuscriptEvidence = [{ selectionId: f.sid }];
  assert.throws(() => c.derive(f.artifact, link, f.params), /actually read source/);
  const repeated = fixture();
  const id = context.read(repeated.artifact, ["claim"]).blocks[0].evidenceOptions[0].selectionId;
  ambiguous(repeated).manuscriptEvidence = [{ selectionId: id }];
  assert.throws(() => c.derive(repeated.artifact, link, repeated.params), correction);
});

test("previews, other tasks, forged IDs and unread context grant no interpretation credit", () => {
  for (const mode of ["unread", "other_job", "other_link", "other_manuscript", "forged", "duplicate"]) {
    const f = fixture(mode !== "unread");
    if (mode === "other_job") f.artifact.jobId = "another-job";
    if (mode === "other_link") f.artifact.linkId = "another-link";
    if (mode === "other_manuscript") f.artifact.manuscriptContext.sourceHash = "different-document";
    if (mode === "forged") ambiguous(f).manuscriptEvidence = [{ selectionId: "sel-forged" }];
    if (mode === "duplicate") ambiguous(f).manuscriptEvidence.push(ambiguous(f).manuscriptEvidence[0]);
    ambiguous(f).resolution = null; const before = structuredClone(f);
    assert.throws(() => c.derive(f.artifact, link, f.params), e => e instanceof ReviewError && !(e instanceof CorrectableToolInput));
    assert.deepEqual(f, before);
  }
});

test("manuscript context cannot replace source support or be borrowed by another dimension", () => {
  const f = fixture(); ambiguous(f).evidence = [{ selectionId: f.ctx }];
  assert.throws(() => c.derive(f.artifact, link, f.params), /actually read cited source/);
  ambiguous(f).evidence = []; assert.throws(() => c.derive(f.artifact, link, f.params), /needs actual read evidence/);
  const g = fixture(); g.params.components[0].manuscriptEvidence = ambiguous(g).manuscriptEvidence;
  assert.throws(() => c.derive(g.artifact, link, g.params), /only to a manuscript-ambiguous/);
});

test("context is local, bounded, whole and never automatically read", () => {
  const ctx = context.freeze(document, link), packet = context.catalog(ctx);
  assert.deepEqual(ctx.blocks.map((b: Obj) => b.id), ["definition", "claim", "limit"]);
  assert.equal(packet.readCredit, false); assert.equal(packet.completeManuscript, false); assert.equal(packet.blocks[0].text, undefined);
  assert.equal(packet.blocks[0].preview, undefined, "The pre-freeze registry does not leak manuscript context previews");
  const unstyled = structuredClone(document); unstyled.segments[4].kind = "paragraph";
  assert.deepEqual(context.freeze(unstyled, link).blocks.map((b: Obj) => b.id), ["definition", "claim", "limit"]);
  const large = structuredClone(document); large.segments[1].text = "😀".repeat(context.MAX_CHARACTERS + 1);
  const bounded = context.freeze(large, link);
  assert.equal(bounded.blocks.some((b: Obj) => b.id === "definition"), false); assert.equal(bounded.omitted[0].blockId, "definition");
  assert.equal(bounded.blocks.find((b: Obj) => b.id === "claim").text, link.claim.quote);
  const f = fixture(false), before = structuredClone(f.artifact);
  for (const ids of [[], ["r1"], ["definition", "definition"], ["../../other"], ["a", "b", "c", "d", "e"]])
    assert.throws(() => context.read(f.artifact, ids), /frozen manuscript context/);
  assert.deepEqual(f.artifact, before);
  delete f.artifact.componentPlan; assert.throws(() => context.read(f.artifact, ["definition"]), /Freeze a manuscript-ambiguous/);
});

test("core tool freezes context, requires the plan, preserves receipts and rejects altered context atomically", () => {
  let state = agentStart(document, null, "j", referenceStart(document).entries, null, null, "", CONCERN_POLICY);
  Object.assign(state.jobs[0], { links: [link], prepared: [link.id], indexFinished: true, bindings: { "ref-0001": { candidateId: "candidate", status: "machine_match" } } });
  state.sources = fixture().artifact.sources;
  const task = agentTask(document, state, job.id, "assess", link.id, "en"); let artifact = task.artifact;
  assert.equal(task.contract.execution.freshRetryAllowed, false); assert.equal(task.packet.manuscriptContext.readCredit, false);
  assert.doesNotMatch(task.packet.task, /must remain unresolved/);
  assert.throws(() => agentTool(document, state, artifact, "read_citation_context", { ids: ["definition"] }), /Freeze claim components/);
  const registered: any = agentTool(document, state, artifact, "register_reference_components", fixture().selected);
  state = registered.state; artifact = registered.artifact; const frozen = structuredClone(artifact.componentPlan);
  const read: any = agentTool(document, state, artifact, "read_citation_context", { ids: ["definition"] });
  state = read.state; artifact = read.artifact;
  assert.equal(read.result.sourceSupportCredit, false); assert.equal(state.jobs[0].manuscriptPassages[0].text, document.segments[1].text);
  assert.equal(state.jobs[0].passages.length, 0); assert.deepEqual(artifact.componentPlan, frozen);
  const bad = structuredClone(artifact); bad.manuscriptContext.blocks[0].text = "forged replacement";
  assert.throws(() => agentTool(document, state, bad, "read_citation_context", { ids: ["definition"] }), /Frozen manuscript context changed/);
  assert.throws(() => agentTool(document, state, artifact, "register_reference_components", fixture().selected), /immutable/);
});

test("captured clear-plan failure: new jobs can inspect bounded definitions without inventing an ambiguous dimension", () => {
  const f = fixture(false, c.READABLE_CONTEXT_UNCERTAINTY);
  const selected = structuredClone(f.selected); selected.dimensions[4].status = "present"; selected.dimensions[4].uncertaintyBasis = null;
  f.artifact.componentPlan = c.freeze(document, { ...job, componentUncertaintyPolicy: c.READABLE_CONTEXT_UNCERTAINTY }, link,
    c.resolvePlan(document, { ...job, componentUncertaintyPolicy: c.READABLE_CONTEXT_UNCERTAINTY }, link, selected));
  const plan = structuredClone(f.artifact.componentPlan), sourceReads = structuredClone(f.artifact.read);
  const read = context.read(f.artifact, ["definition", "claim", "limit"]);
  assert.equal(read.sourceSupportCredit, false); assert.equal(read.blocks[0].text, document.segments[1].text);
  assert.deepEqual(f.artifact.componentPlan, plan); assert.deepEqual(f.artifact.read, sourceReads);
  assert.deepEqual(f.artifact.manuscriptContextRead, ["definition", "claim", "limit"]);
  const before = structuredClone(f.artifact);
  for (const ids of [[], ["r1"], ["definition", "definition"], ["a", "b", "c", "d", "e"]])
    assert.throws(() => context.read(f.artifact, ids), /frozen manuscript context/);
  assert.deepEqual(f.artifact, before, "Clear-plan access never widens the window or mutates rejected reads");
  const old = structuredClone(f.artifact); old.componentUncertaintyPolicy = c.CONTEXT_UNCERTAINTY;
  assert.throws(() => context.read(old, ["definition"]), /Freeze a manuscript-ambiguous/);
  delete f.artifact.componentPlan; assert.throws(() => context.read(f.artifact, ["definition"]), /Freeze a manuscript-ambiguous/);
});

test("captured uncertain-assertion failure: declared ambiguity can resolve with separate actual manuscript and source grounds", () => {
  const f = fixture(true, c.READABLE_CONTEXT_UNCERTAINTY, true), before = structuredClone(f);
  const saved = c.derive(f.artifact, link, f.params);
  assert.equal(f.artifact.componentPlan.contract, c.READABLE_CONTEXT_VERSION);
  assert.equal(f.artifact.componentPlan.dimensions[0].status, "uncertain");
  assert.equal(saved.verdict, "supported"); assert.equal(saved.question, null);
  assert.equal(saved.components[0].manuscriptEvidence[0].quote, document.segments[1].text);
  assert.equal(saved.components[0].evidence[0].sourceId, "source"); assert.equal(saved.coverage[0].evidence.length, 1);
  assert.deepEqual(f, before, "Neither meaning nor source verdict is promoted or rewritten by inspection");
});

test("an inconclusive core assertion stays unresolved with no invented interpretation or question", () => {
  const f = fixture(true, c.READABLE_CONTEXT_UNCERTAINTY, true);
  for (const row of f.params.components) { row.verdict = "unresolved"; row.interpretation = null; row.resolution = null; row.evidence = []; }
  const saved = c.derive(f.artifact, link, f.params);
  assert.equal(saved.verdict, "unresolved"); assert.equal(saved.question, null);
  assert.equal(saved.components[0].interpretation, null); assert.equal(saved.components[0].manuscriptEvidence.length, 1);
  assert.deepEqual(saved.coverage[0].evidence, []);
  f.params.components[0].interpretation = "An unsupported guess";
  assert.throws(() => c.derive(f.artifact, link, f.params), correction);
});

test("ambiguous assertions do not relax declaration, actual-read, evidence-namespace or historical guards", () => {
  const f = fixture(true, c.READABLE_CONTEXT_UNCERTAINTY, true);
  f.params.components[0].evidence = [{ selectionId: f.ctx }];
  assert.throws(() => c.derive(f.artifact, link, f.params), /actually read cited source/);
  f.params.components[0].evidence = [{ selectionId: f.sid }]; f.params.components[0].manuscriptEvidence = [];
  assert.throws(() => c.derive(f.artifact, link, f.params), correction);
  for (const policy of [undefined, c.SOURCE_UNCERTAINTY, c.CONTEXT_UNCERTAINTY]) {
    const legacyJob = { ...job, componentUncertaintyPolicy: policy }, dimensions = structuredClone(f.artifact.componentPlan.dimensions);
    for (const d of dimensions) { delete d.id; delete d.label; delete d.spans; if (!policy) delete d.uncertaintyBasis; }
    assert.throws(() => c.freeze(document, legacyJob, link, { dimensions }), /Identify the citation's core assertion/);
  }
  const missing = structuredClone(f.selected); missing.dimensions[0].status = "not_stated"; missing.dimensions[0].selectionId = null; missing.dimensions[0].uncertaintyBasis = null;
  const currentJob = { ...job, componentUncertaintyPolicy: c.READABLE_CONTEXT_UNCERTAINTY };
  assert.throws(() => c.freeze(document, currentJob, link, c.resolvePlan(document, currentJob, link, missing)), /Identify the citation's core assertion/);
});

test("new job task advertises both legal assertion statuses and retains legacy jobs and context scope across boundaries", () => {
  const state = agentStart(document, null, "j", referenceStart(document).entries, null, null, "", CONCERN_POLICY);
  Object.assign(state.jobs[0], { links: [link], prepared: [link.id], indexFinished: true, bindings: { "ref-0001": { candidateId: "candidate", status: "machine_match" } } });
  state.sources = fixture().artifact.sources;
  // This regression pins v4; v5 has separate reviewer-confirmation controls.
  state.jobs[0].componentUncertaintyPolicy = c.READABLE_CONTEXT_UNCERTAINTY;
  for (const language of ["en", "ko"]) {
    const task = agentTask(document, state, "j", "assess", link.id, language);
    assert.equal(task.artifact.componentContract, c.READABLE_CONTEXT_VERSION); assert.equal(task.contract.execution.freshRetryAllowed, false);
    const spec = task.contract.tools.find((t: Obj) => t.name === "register_reference_components");
    assert.match(spec.description, /present or uncertain/); assert.match(task.packet.componentAccounting.instruction, /Do not invent an ambiguous/);
  }
  const task = agentTask(document, state, "j", "assess", link.id);
  const registered: any = agentTool(document, state, task.artifact, "register_reference_components", fixture(true, c.READABLE_CONTEXT_UNCERTAINTY, true).selected);
  const read: any = agentTool(document, registered.state, registered.artifact, "read_citation_context", { ids: ["definition"] });
  assert.equal(read.state.jobs[0].manuscriptPassages.length, 1); assert.equal(read.state.jobs[0].passages.length, 0);
  const tampered = structuredClone(read.artifact); tampered.componentUncertaintyPolicy = c.CONTEXT_UNCERTAINTY;
  assert.throws(() => agentTool(document, read.state, tampered, "read_citation_context", { ids: ["definition"] }), /policy changed/);
  const legacy = structuredClone(state); legacy.jobs[0].componentUncertaintyPolicy = c.CONTEXT_UNCERTAINTY;
  const oldTask = agentTask(document, legacy, "j", "assess", link.id, "en");
  assert.equal(oldTask.artifact.componentContract, c.CONTEXT_VERSION);
  assert.match(oldTask.contract.tools.find((t: Obj) => t.name === "register_reference_components").description, /assertion must be present\./);
  assert.throws(() => agentTool(document, legacy, oldTask.artifact, "register_reference_components",
    fixture(true, c.READABLE_CONTEXT_UNCERTAINTY, true).selected), /Identify the citation's core assertion/);
});

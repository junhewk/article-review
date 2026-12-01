import assert from "node:assert/strict";
import { test } from "node:test";
import { backboneStart, backboneContract, backboneTool, backboneReadingStatus, BACKBONE_LIMITS } from "./argument-backbone.ts";
import { sourceReadingGroups } from "./source-reading.ts";

const doc = { sha256: "ab".repeat(32), segments: [
  { segment_id: "a", kind: "paragraph", locator: "paragraph:1", text: "Public synthetic safety example. ".repeat(450) },
  { segment_id: "b", kind: "paragraph", locator: "paragraph:2", text: "A proposed policy, its conditions, and an illustration." },
  { segment_id: "c", kind: "paragraph", locator: "paragraph:3", text: "A conditional conclusion and a reply to an objection." },
] };
function prepared() {
  let state = backboneStart(doc, "test-task");
  for (const group of sourceReadingGroups(doc)) {
    let after = null;
    do {
      const read = backboneTool(doc, state, "read_group", { groupId: group.id, after }, "en");
      state = read.state; after = read.result.nextCursor;
    } while (after);
  }
  return state;
}
function payload(state: ReturnType<typeof prepared>) {
  const selection = (blockId: string) => state.reading.selections.filter(s => s.blockId === blockId).map(s => s.selectionId);
  const step = (id: string, role: string, claimType: string, block: string) => ({ id, role, claimType,
    statement: `Synthetic substantive claim ${id}`, attribution: "source_grounded", selectionIds: selection(block),
    conditions: id === "C" ? ["When the stated funding condition holds"] : id === "N"
      ? ["The outcome can be prevented", "Prevention costs no comparable good"] : [], qualifications: [] });
  return { problem: { statement: "Which safety measure should the facility take?", selectionIds: selection("a") },
    steps: [step("P", "premise", "evaluative", "a"), step("N", "premise", "normative", "b"),
      step("I", "intermediate_conclusion", "comparative", "b"), step("C", "main_conclusion", "normative", "c")],
    connections: [{ id: "joint", from: ["P", "N"], to: "I", kind: "support", explanation: "Joint substantive reasons",
      inference: { kind: "rule_application", ruleId: "N", bindings: [{ conditionIndex: 0, groundIds: ["P"] }, { conditionIndex: 1, groundIds: ["P"] }] },
      attribution: "model_reconstructed", selectionIds: [] }, { id: "apply", from: ["I"], to: "C", kind: "dependency",
      inference: { kind: "reasoning", ruleId: null, bindings: [] },
      explanation: "A conditional application", attribution: "author_stated", selectionIds: selection("c") }],
    supportingMaterial: [{ id: "example", kind: "thought_experiment", title: "Synthetic illustration", summary: "An illustration of the policy, not another premise chain",
      targetStepIds: ["N"], selectionIds: selection("b") }, { id: "reply", kind: "reply", title: "Reply on the limitation", summary: "The author's reply retains a limitation",
      targetStepIds: ["C"], selectionIds: selection("c") }], mainConclusionId: "C", scope: "Main synthetic reasoning only", limits: "Not semantic verification" };
}

test("the new contract permits one integrated submission, not incremental graph building", () => {
  const contract = backboneContract("en");
  assert.ok(contract.tools.some(t => t.name === "submit_backbone"));
  assert.equal(contract.tools.some(t => t.name === "update_diagram"), false);
  assert.equal("reserve" in contract || "execution" in contract, false, "no request budget or execution policy");
  assert.equal(contract.limits.steps, 16);
  assert.equal(contract.purpose, "human_review_draft");
  assert.equal(contract.semanticCertification, false);
  assert.equal(contract.reproduceReference, false);
  assert.equal(contract.autoLogicalCorrection, false);
  contract.tools.length = 0;
  assert.equal(backboneContract("en").tools.length, 5);
});

test("directory previews do not count as reading; a draft from partial reading records its coverage", () => {
  const original = backboneStart(doc, "test-task"), complete = prepared();
  assert.throws(() => backboneTool(doc, original, "document_outline", { after: "" }, "en"),
    (error: any) => error.name === "CorrectableToolInput" && /null to start/.test(error.message));
  const directory = backboneTool(doc, original, "document_outline", { after: null }, "en");
  assert.equal(directory.result.readCredit, false);
  assert.equal(backboneReadingStatus(doc, directory.state).complete, false);
  // Nothing was read: no selector exists to cite, so a draft that cites one is refused.
  assert.throws(() => backboneTool(doc, directory.state, "submit_backbone", payload(complete), "en"));
  const read = backboneTool(doc, original, "read_group", { groupId: directory.result.groups[0].id, after: null }, "en");
  assert.ok(read.result.nextCursor);
  const ids = read.state.reading.selections.map(s => s.selectionId);
  const partial = payload(read.state);
  for (const record of [partial.problem, ...partial.steps, ...partial.supportingMaterial]) record.selectionIds = ids.slice(0, 1);
  partial.connections[1].selectionIds = ids.slice(0, 1);
  const saved = backboneTool(doc, read.state, "submit_backbone", partial, "en");
  assert.equal(saved.result.status, "complete");
  assert.equal(saved.result.coverage.complete, false);
  assert.ok(saved.result.coverage.unreadGroups > 0);
  assert.deepEqual(original, backboneStart(doc, "test-task"));
});

test("a complete backbone preserves joint grounds, conditions and attached material without extra steps", () => {
  const state = prepared(), before = structuredClone(state);
  const saved = backboneTool(doc, state, "submit_backbone", payload(state), "en");
  assert.equal(saved.done, true); assert.equal(saved.state.status, "complete");
  assert.equal(saved.result.reviewStatus, "unreviewed_draft");
  assert.equal(saved.result.completionMeaning, "submission_only");
  assert.deepEqual(saved.result.connections[0].from, ["P", "N"]);
  assert.equal(saved.result.steps.length, 4); assert.equal(saved.result.supportingMaterial.length, 2);
  assert.equal(saved.result.steps.at(-1).conditions[0], "When the stated funding condition holds");
  assert.equal(saved.result.supportingMaterial[0].evidence[0].quote, doc.segments[1].text);
  assert.equal(saved.result.problem.evidence[0].quote, state.reading.selections[0].quote);
  assert.equal(JSON.stringify(saved.result).includes('"selectionIds"'), true, "Canonical joined passages retain their receipt provenance");
  assert.equal(saved.result.coverage.complete, true);
  assert.deepEqual(state, before);
  // A saved draft does not close the task: a later submission replaces it.
  const changed = payload(state); changed.scope = "A narrower synthetic scope";
  const again = backboneTool(doc, saved.state, "submit_backbone", changed, "en");
  assert.equal(again.result.scope, "A narrower synthetic scope");
});

test("unknown targets, extra main conclusions, disconnected claims and repeated premises fail atomically", () => {
  const state = prepared(), before = structuredClone(state);
  const variants = [
    (p: any) => { p.supportingMaterial[0].targetStepIds = ["unknown"]; },
    (p: any) => { p.steps[0].role = "main_conclusion"; },
    (p: any) => { p.connections[0].from = ["N"]; },
    (p: any) => { p.connections[0].from = ["P", "P", "N"]; },
    (p: any) => { p.mainConclusionId = "missing"; },
  ];
  for (const change of variants) {
    const p = payload(state); change(p);
    assert.throws(() => backboneTool(doc, state, "submit_backbone", p, "en"));
    assert.deepEqual(state, before);
  }
});

test("rule applications bind every antecedent to the actual joint case grounds", () => {
  const state = prepared();
  for (const change of [
    (p: any) => { p.connections[0].inference.bindings.pop(); },
    (p: any) => { p.connections[0].inference.bindings[0].groundIds = ["N"]; },
    (p: any) => { p.connections[0].inference.bindings[0].groundIds = ["missing"]; },
    (p: any) => { p.connections[0].inference.bindings[0].conditionIndex = 4; },
    (p: any) => { p.connections[0].inference.bindings[0].conditionIndex = 1; },
    (p: any) => { p.connections[0].from.push("C"); },
    (p: any) => { p.connections[1].inference.ruleId = "N"; },
  ]) {
    const p = payload(state); change(p);
    assert.throws(() => backboneTool(doc, state, "submit_backbone", p, "en"));
    assert.equal(state.status, "reading");
  }
});

test("later implications and steps off the main chain are saved as drafted", () => {
  const state = prepared(), p = payload(state);
  p.steps.push({ ...p.steps[2], id: "later", statement: "A further consequence of the main claim" });
  p.connections.push({ ...p.connections[1], id: "consequence", from: ["C"], to: "later",
    inference: { kind: "implication", ruleId: null, bindings: [] } });
  const saved = backboneTool(doc, state, "submit_backbone", p, "en");
  assert.equal(saved.result.steps.at(-1).id, "later");
  assert.deepEqual(saved.result.connections.at(-1).from, ["C"]);
  const unattached = structuredClone(p); unattached.connections.at(-1)!.inference.kind = "reasoning";
  assert.equal(backboneTool(doc, state, "submit_backbone", unattached, "en").result.status, "complete");
  const loose = structuredClone(p); loose.connections = loose.connections.filter((c: any) => c.to !== "C");
  assert.equal(backboneTool(doc, state, "submit_backbone", loose, "en").result.status, "complete", "the main claim may stand without a drafted link");
});

test("evidence is task-issued and cannot be invented or silently promoted to author meaning", () => {
  const state = prepared(), p = payload(state);
  p.steps[0].selectionIds = ["s999"];
  assert.throws(() => backboneTool(doc, state, "submit_backbone", p, "en"), /actually delivered/);
  const noSource = payload(state); noSource.connections[1].selectionIds = [];
  assert.throws(() => backboneTool(doc, state, "submit_backbone", noSource, "en"), /actual-read evidence/);
  const inferred = payload(state); inferred.steps[0].attribution = "model_inferred"; inferred.steps[0].selectionIds = [];
  const saved = backboneTool(doc, state, "submit_backbone", inferred, "en");
  assert.equal(saved.result.steps[0].attribution, "model_inferred");
  assert.deepEqual(saved.result.steps[0].evidence, []);
});

test("capacity is a structural bound, not permission to truncate a submission", () => {
  const state = prepared(), p = payload(state);
  p.steps = Array.from({ length: BACKBONE_LIMITS.steps + 1 }, (_, index) => ({ ...p.steps[0], id: `p${index}` }));
  assert.throws(() => backboneTool(doc, state, "submit_backbone", p, "en"), /array too large/i);
  assert.equal(state.status, "reading"); assert.equal(state.result, undefined);
});

test("an explicit incomplete ending preserves scope and receipts without inventing a graph", () => {
  const state = backboneStart(doc, "short-task");
  const done = backboneTool(doc, state, "finish_incomplete", { scope: "Not enough source read", limits: "Budget ended" }, "en");
  assert.equal(done.done, true); assert.equal(done.state.status, "incomplete");
  assert.equal(done.result.coverage.complete, false); assert.equal(done.result.steps, undefined);
  assert.equal(state.status, "reading");
});

test("every proposition is one line: a line break is a correctable rejection, an overlong one a schema rejection", () => {
  const state = prepared();
  for (const change of [(p: any) => { p.steps[0].statement = "First line\nsecond line"; }, (p: any) => { p.problem.statement = "A\rB"; },
    (p: any) => { p.supportingMaterial[0].title = "Two\nlines"; }]) {
    const p = payload(state); change(p);
    assert.throws(() => backboneTool(doc, state, "submit_backbone", p, "en"), (e: any) => e.name === "CorrectableToolInput" && /one line/.test(e.message));
  }
  const long = payload(state); long.steps[0].statement = "x".repeat(241);
  assert.throws(() => backboneTool(doc, state, "submit_backbone", long, "en"));
  const fits = payload(state); fits.steps[0].statement = "x".repeat(240);
  assert.equal(backboneTool(doc, state, "submit_backbone", fits, "en").result.status, "complete");
  const ko = payload(state); ko.steps[0].statement = "가".repeat(121);
  assert.throws(() => backboneTool(doc, state, "submit_backbone", ko, "ko"));
  const schema = backboneContract("en").tools.find(t => t.name === "submit_backbone")!.parameters as any;
  assert.match(schema.properties.steps.items.properties.statement.description, /One line/);
  assert.equal(schema.properties.supportingMaterial.items.required.includes("title"), true);
});

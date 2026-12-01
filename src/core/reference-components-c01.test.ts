/**
 * core/tests/test_reference_components.py's public replay of a real captured submission (c01, and
 * its v48 form with the obsolete `coverage` field), ported with the pytest's own assertions: the
 * model's choices are replayed offline, with selection IDs reissued for this isolated source and
 * job, the obsolete duplicate submission refused rather than stripped, and no verdict or reason
 * repaired. All fixture text is public (test/fixtures/reference_component_c01*.json).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { agentStart, agentTask, agentTool } from "./reference-agent.ts";
import { hash, referenceStart } from "./reference-review.ts";
import { DERIVATION } from "./reference-components.ts";
import { ReviewError } from "./errors.ts";
import { repo } from "./oracle.ts";

type Obj = Record<string, any>;

function tool(doc: Obj, state: Obj, task: Obj, name: string, params: Obj): [Obj, Obj] {
  const reply = agentTool(doc, state, task.artifact, name, params) as Obj;
  task.artifact = reply.artifact;
  return [reply.state, reply.result];
}

for (const filename of ["reference_component_c01.json", "reference_component_c01_v48.json"]) {
  test(`the public replay ${filename} uses one ledger without promoting auxiliary reads`, () => {
    const file = path.join(repo, "test", "fixtures", filename), original = fs.readFileSync(file);
    const data = JSON.parse(original.toString("utf8"));
    const doc = { sha256: hash(data.claim), segments: ["Introduction", data.claim, "References", data.reference]
      .map((text, i) => ({ segment_id: `s${i}`, locator: `p:${i}`, kind: "paragraph", text })) };
    let state = agentStart(doc, null, "j1", referenceStart(doc).entries);
    let task = agentTask(doc, state, "j1", "index");
    [state] = tool(doc, state, task, "read_reference", { sourceId: "manuscript", ids: ["s1"] });
    [state] = tool(doc, state, task, "propose_reference_link", { id: "l1", claim: { blockId: "s1", quote: data.claim },
      referenceIds: ["ref-0001"], priority: "normal", reason: "Public replay" });
    [state] = tool(doc, state, task, "finish_reference_task", { summary: "Public replay", limits: "No inference or scholarly transport" });
    // Captured source material injected, not an assertion about acquisition quality.
    state.sources = [{ id: "public-body", candidateId: "public-candidate", kind: "fulltext", blocks: data.blocks, warnings: [] }];
    const job = state.jobs[0];
    job.bindings = { "ref-0001": { candidateId: "public-candidate", status: "machine_match", title: "OpenSAFELY public replay" } };
    job.prepared = ["l1"];
    task = agentTask(doc, state, "j1", "assess", "l1");
    [state] = tool(doc, state, task, "register_reference_components", data.registration);
    const issued: Record<string, Obj[]> = {};
    for (const block of data.blocks) {
      let read: Obj;
      [state, read] = tool(doc, state, task, "read_reference", { sourceId: "public-body", ids: [block.id] });
      issued[block.id] = read.blocks[0].evidenceOptions;
    }
    const plan = Object.fromEntries(task.artifact.componentPlan.dimensions.map((d: Obj) => [d.kind, d.id]));
    const submitted = structuredClone(data.originalSubmission);
    for (const row of submitted.components) {
      row.componentId = plan[data.componentIds[row.componentId]];
      for (const q of row.evidence) {
        const old = data.selectors[q.selectionId], block = data.blocks.find((b: Obj) => b.id === old.blockId);
        q.selectionId = issued[old.blockId].find(o => o.kind === old.kind && (o.quote ?? block.text) === old.quote)!.selectionId;
        delete q.referenceId; // Current wire IDs already bind the cited reference.
      }
    }
    const before = structuredClone(state);
    if ("coverage" in submitted) {
      assert.throws(() => tool(doc, state, task, "save_reference_assessment", submitted), (e: Error) => e instanceof ReviewError && /Unexpected tool fields/.test(e.message));
    }
    assert.deepEqual(state, before);
    const single = Object.fromEntries(["components", "reason", "limits", "question"].map(k => [k, submitted[k]]));
    [state] = tool(doc, state, task, "save_reference_assessment", single);
    const record = state.jobs[0].assessments[0];
    assert.equal(record.verdict, "supported");
    assert.equal(record.question, null);
    assert.equal(record.coverageOrigin, DERIVATION);
    assert.equal(record.verdictOrigin, DERIVATION);
    const evidence: Obj[] = record.coverage[0].evidence;
    const expected = "coverage" in submitted ? ["p10", "table-row-194", "table-row-196"] : ["p10", "p31"];
    assert.equal(evidence.length, expected.length);
    assert.deepEqual(new Set(evidence.map(q => q.blockId)), new Set(expected));
    assert.equal(record.read.length, data.blocks.length);
    assert.equal(state.jobs[0].passages.length, data.blocks.length);
    if (!("coverage" in submitted)) {
      assert.equal(record.components[record.components.length - 1].applicable, false);
      // The model's bad p31 comparator inference is kept: structural accounting neither fixes nor certifies support.
      assert.ok(!evidence.some(q => q.blockId.startsWith("table")));
    }
    assert.equal(record.components.length, data.originalSubmission.components.length);
    record.components.forEach((row: Obj, i: number) => {
      assert.equal(row.reason, data.originalSubmission.components[i].reason);
      assert.equal(row.verdict, data.originalSubmission.components[i].verdict);
    });
    assert.equal(record.reason, data.originalSubmission.reason);
    assert.equal(record.limits, data.originalSubmission.limits);
    assert.equal("decisions" in state, false);
    assert.ok(fs.readFileSync(file).equals(original));
  });
}

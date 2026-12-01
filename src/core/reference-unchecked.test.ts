/**
 * Per-citation failure (docs/typescript-port.md, citation reliability): the host leaves a citation
 * unchecked, or closes an index that failed after admitting citations. Added after the port, so
 * there is no Python reply to compare; the calls run here directly.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { LINK, document, entries, type Obj } from "./reference-agent-harness.ts";
import { agentCloseIndex, agentFinish, agentLeaveUnchecked, agentStart, agentTask, agentTool } from "./reference-agent.ts";

const doc = document();
const started = (): Obj => agentStart(doc, null, "j1", entries(doc));
function index(state: Obj, links: Obj[], finish = true): Obj {
  let task = agentTask(doc, state, "j1", "index"), reply: Obj;
  const step = (name: string, params: Obj) => { reply = agentTool(doc, state, task.artifact, name, params) as Obj; state = reply.state; task.artifact = reply.artifact; };
  step("read_reference", { sourceId: "manuscript", ids: ["s1"] });
  for (const link of links) step("propose_reference_link", link);
  if (finish) step("finish_reference_task", { summary: "인용", limits: "전체 아님" });
  return state;
}

test("a citation left unchecked counts as resolved for completion; nothing else does", () => {
  let state = index(started(), [LINK(doc, "l1"), LINK(doc, "l2", { referenceIds: ["ref-0002"] })]);
  assert.throws(() => agentFinish(doc, state, "j1", "complete"), /must finish each proposed citation/);
  state = agentLeaveUnchecked(doc, state, "j1", "l1", "assess", "Evidence selection must belong to one actually read cited source");
  assert.deepEqual(state.jobs[0].uncheckedLinks, [{ linkId: "l1", stage: "assess", reason: "Evidence selection must belong to one actually read cited source" }]);
  assert.equal(state.jobs[0].assessments.length, 0, "no assessment is made for it");
  assert.throws(() => agentFinish(doc, state, "j1", "complete"), /must finish each proposed citation/, "l2 is still open");
  state = agentLeaveUnchecked(doc, state, "j1", "l2", "prepare", "Phase ended repeatedly without a structured submission");
  assert.equal(agentFinish(doc, state, "j1", "complete").jobs[0].status, "complete");
});

test("leaving a citation unchecked: only the host, once, with a reason, in an active indexed job", () => {
  const indexedState = index(started(), [LINK(doc, "l1")]);
  assert.throws(() => agentLeaveUnchecked(doc, started(), "j1", "l1", "assess", "x"), /active indexed/);
  assert.throws(() => agentLeaveUnchecked(doc, indexedState, "j1", "l1", "index", "x"), /active indexed/);
  assert.throws(() => agentLeaveUnchecked(doc, indexedState, "j1", "l1", "assess", "  "), /needs its reason/);
  assert.throws(() => agentLeaveUnchecked(doc, indexedState, "j1", "l9", "assess", "x"));
  const once = agentLeaveUnchecked(doc, indexedState, "j1", "l1", "assess", "x");
  assert.throws(() => agentLeaveUnchecked(doc, once, "j1", "l1", "assess", "x"), /already assessed, deferred or unchecked/);
  const stopped = structuredClone(indexedState); stopped.jobs[0].status = "stopped";
  assert.throws(() => agentLeaveUnchecked(doc, stopped, "j1", "l1", "assess", "x"), /active indexed/);
  assert.equal(indexedState.jobs[0].uncheckedLinks, undefined, "the call returns a new state");
});

test("an index that failed after admitting citations closes as incomplete; an empty one cannot", () => {
  const open = index(started(), [LINK(doc, "l1")], false);
  assert.equal(open.jobs[0].indexFinished, false);
  assert.throws(() => agentCloseIndex(doc, index(started(), [], false), "j1", "length"), /admitted citations/);
  assert.throws(() => agentCloseIndex(doc, open, "j1", ""), /admitted citations/);
  const closed = agentCloseIndex(doc, open, "j1", "Tool input correction allowance exhausted: claim: must be object");
  assert.deepEqual([closed.jobs[0].indexFinished, closed.jobs[0].indexStop, closed.jobs[0].indexError],
    [true, "error", "Tool input correction allowance exhausted: claim: must be object"]);
  assert.throws(() => agentCloseIndex(doc, closed, "j1", "again"), /admitted citations/);
  assert.equal(agentTask(doc, closed, "j1", "prepare", "l1").artifact.stage, "prepare", "its citations go on to preparation");
});

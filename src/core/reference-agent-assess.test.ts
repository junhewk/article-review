/**
 * Stage 6b against the Python core: reference_agent's comparison phase (frozen claim components,
 * reading, receipts, assessments, material requests, raw replies) and the reviewer's actions
 * (decisions, choices, PDFs, notes, checkpoints, budget waits, finishing, reconsideration).
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Agent, CROSSREF_BODY, DIMENSION_KINDS, LINK, Run, assessment, componentPlan, document, entries, indexed, prepared, noNetwork, restoreNetwork, type Obj } from "./reference-agent-harness.ts";
import { fresh } from "./python-values.ts";

before(noNetwork);
after(restoreNetwork);

const TOOLS = ["register_reference_components", "reference_outline", "read_reference", "search_reference", "reference_tables", "search_reference_page",
  "request_reference_materials", "read_scholarly_response", "search_scholarly_response", "save_reference_assessment"];
/** A plan chosen from the issued claim selections: the whole claim for the assertion, a line for another kind when given. */
const selectedPlan = (task: Obj, over: Obj = {}) => ({ dimensions: DIMENSION_KINDS.map(kind => ({ kind,
  status: kind === "assertion" ? "present" : "not_stated", selectionId: kind === "assertion" ? task.packet.componentAccounting.claimSelections[0].selectionId : null,
  reason: "합성 고정 요소", ...(over[kind] ?? {}) })) });

test("assess: the task in ko and en, freezing components, reading and saving", async () => {
  const run = new Run();
  for (const language of ["ko", "en"]) {
    const agent = new Agent(run, document(), language);
    await prepared(agent);
    const task = await agent.task("assess", "l1");
    assert.deepEqual(task.contract.tools.map((t: Obj) => t.name), TOOLS);
    const doc = agent.doc, source = task.artifact.sources[0];
    const tool = (name: string, params: unknown, artifact = task.artifact) => ({ document: doc, state: agent.state, artifact, name, params, language });
    await run.fails("agent_tool", tool("resolve_reference", {}), "Tool is outside this phase");
    await run.fails("agent_tool", tool("read_reference", { sourceId: source.id, ids: ["abstract"] }), "Freeze claim components before source navigation or assessment");
    await run.fails("agent_tool", tool("save_reference_assessment", {}), "Freeze claim components before source navigation or assessment");
    await run.fails("agent_read_response", { ...tool("read_scholarly_response", { lookupId: "lookup-1", offset: 0, length: 10 }), response: {} }, "Freeze claim components under the current contract before raw reads");
    for (const [label, params, error] of [
      ["mixed fields", { dimensions: [{ ...selectedPlan(task).dimensions[0], quote: "x" }] }, "Select claim evidence IDs without retyping or mixing quotes"],
      ["an unissued selection", selectedPlan(task, { assertion: { selectionId: "claim-sel-forged" } }), "Claim evidence must be issued for this exact citation task"],
      ["not_stated with a selection", selectedPlan(task, { quantity: { selectionId: task.packet.componentAccounting.claimSelections[0].selectionId } }), "A not_stated dimension needs selectionId=null"],
      ["no assertion", selectedPlan(task, { assertion: { status: "uncertain" } }), "Identify the citation's core assertion"],
      ["six dimensions", { dimensions: selectedPlan(task).dimensions.slice(1) }, "Account for each claim dimension exactly once"],
      ["an extra field", { ...selectedPlan(task), extra: 1 }, "Unexpected component plan fields"],
      ["a legacy quote not in the claim", componentPlan("Invented"), "A claim component needs an exact manuscript excerpt"],
      ["a legacy not_stated quote", { dimensions: componentPlan(task.packet.claim.claim.quote).dimensions.map((d: Obj) => d.kind === "other" ? { ...d, quote: "x" } : d) }, "A not_stated dimension must have an empty quote"],
    ] as [string, unknown, string][]) await run.fails("agent_tool", tool("register_reference_components", params), error, label);
    const frozen = await agent.ok(task, "register_reference_components", selectedPlan(task, language === "en" ? { quantity: { status: "uncertain", selectionId: task.packet.componentAccounting.claimSelections[0].selectionId } } : {}));
    assert.equal(frozen.result.adopted, false);
    await agent.rejects(task, "register_reference_components", selectedPlan(task), "Claim component plan is immutable");
    const unplanned = fresh(task.artifact);
    unplanned.componentPlan = null;
    await run.fails("agent_tool", tool("register_reference_components", selectedPlan(task), unplanned), "Claim component plan is immutable", "a plan frozen in the job");
    const reread = await agent.task("assess", "l1");
    assert.ok(reread.packet.componentAccounting.plan && !reread.packet.sources[0].entrypoint.requiresComponentPlan);
    await agent.ok(task, "reference_outline", { sourceId: source.id, after: 0 });
    await agent.ok(task, "reference_tables", { sourceId: source.id, after: 0 });
    await agent.ok(task, "search_reference", { sourceId: source.id, query: "navigation" });
    await agent.ok(task, "search_reference_page", { sourceId: source.id, query: "Signs", after: 0 });
    await agent.rejects(task, "read_reference", { sourceId: "outside", ids: ["abstract"] }, "Unknown tool value");
    for (const ids of [["missing"], ["abstract", "missing"]]) await agent.rejects(task, "read_reference", { sourceId: source.id, ids }, "Read one to four existing unique blocks, at most 32000 characters", true);
    const params = assessment({ ...task, artifact: { ...task.artifact, componentPlan: agent.state!.jobs[0].componentPlans.l1 } });
    await agent.rejects(task, "save_reference_assessment", params, "Evidence selection must belong to one actually read cited source", false, "save before reading");
    await agent.ok(task, "read_reference", { sourceId: source.id, ids: ["abstract"] });
    await agent.ok(task, "read_reference", { sourceId: source.id, ids: ["abstract"] }, "read again");
    assert.equal((await agent.m("agent_passages", { job_id: "j1", link_id: "l1" })).total, 1);
    const forged = fresh(params);
    forged.components[0].evidence[0].selectionId = "not-issued";
    await agent.rejects(task, "save_reference_assessment", forged, "Evidence selection must belong to one actually read cited source", false, "a forged selection");
    const { question: _q, ...missing } = params;
    await agent.rejects(task, "save_reference_assessment", missing, "Unexpected tool fields", false, "no question field");
    for (const question of ["", "  ", 1, false, [], {}, "x".repeat(4001)]) {
      await agent.rejects(task, "save_reference_assessment", { ...params, question }, "Missing or oversized text", false, `question ${JSON.stringify(question).slice(0, 20)}`);
    }
    await agent.rejects(task, "save_reference_assessment", { ...params, verdict: "supported" }, "Unexpected tool fields", false, "a verdict submitted");
    const noBasis = fresh(params);
    noBasis.components[0].evidence = [];
    await agent.rejects(task, "save_reference_assessment", { ...noBasis, question: "한 환경의 결과를 모든 환경으로 확대했는가?" }, "A component judgment needs actual read evidence");
    const dup = fresh(params);
    dup.components[0].evidence.push(dup.components[0].evidence[0]);
    await agent.rejects(task, "save_reference_assessment", dup, "Duplicate component evidence");
    if (language === "en") {
      // The uncertain quantity must stay unresolved: corrected, the plan unchanged.
      const uncertain = assessment({ ...task, artifact: { ...task.artifact } }, "ref-0001", "partial");
      await agent.rejects(task, "save_reference_assessment", uncertain, "An uncertain claim dimension must remain unresolved; the frozen plan cannot change", true);
      uncertain.components[1] = { ...uncertain.components[1], verdict: "unresolved", evidence: [] };
      for (const verdict of ["supported", "unresolved"]) {
        const asked = fresh(uncertain);
        asked.components[0].verdict = verdict;
        await agent.rejects(task, "save_reference_assessment", { ...asked, question: "전문을 확인해 주십시오." }, null, false, `${verdict} with a question`);
      }
      const notStated = fresh(uncertain);
      notStated.components.push({ componentId: task.artifact.componentPlan.dimensions[2].id, verdict: "unresolved", reason: "명시 없음", evidence: [] });
      const saved = await agent.ok(task, "save_reference_assessment", { ...notStated, question: "한 환경의 결과를 모든 환경으로 확대했는가?" }, "a partial comparison with a question");
      assert.ok(saved.done);
    } else {
      const saved = await agent.ok(task, "save_reference_assessment", params);
      assert.deepEqual(saved.result, { saved: "assessment-1", adopted: false });
    }
    await agent.rejects(task, "read_reference", { sourceId: source.id, ids: ["abstract"] }, "Phase already submitted");
    await agent.m("agent_passages", { job_id: "j1", link_id: "l1" }, "receipts after the assessment");
    await agent.m("agent_progress", { job_id: "j1", link_id: "l1", language }, "progress after");
  }
  run.check();
});

test("every verdict can finish without a question; the contracts and bindings a phase was frozen with", async () => {
  const run = new Run();
  for (const verdict of ["supported", "partial", "contradicted", "unresolved"]) {
    const agent = new Agent(run, document());
    await prepared(agent);
    const task = await agent.task("assess", "l1");
    const source = task.artifact.sources[0];
    await agent.ok(task, "read_reference", { sourceId: source.id, ids: ["abstract"] });
    if (verdict === "partial") {
      const doc = agent.doc;
      for (const [k, v, error] of [["evidenceContract", "reference-evidence-selection-1", "Reference evidence contract changed; create a fresh phase"],
        ["componentContract", "old", "Reference component contract changed; create a fresh phase"],
        ["assessmentContract", "old", "Reference assessment contract changed; create a fresh phase"]] as [string, string, string][]) {
        await run.fails("agent_tool", { document: doc, state: agent.state, artifact: { ...task.artifact, [k]: v }, name: "reference_outline", params: { sourceId: source.id, after: 0 } }, error);
      }
      const changed = fresh(task.artifact);
      changed.componentPlan.dimensions[0].reason = "바뀐 이유";
      await run.fails("agent_tool", { document: doc, state: agent.state, artifact: changed, name: "save_reference_assessment", params: assessment(task) }, "Frozen claim component plan changed");
      const rebound = fresh(agent.state);
      rebound.sources.push({ id: "fulltext-x", candidateId: rebound.jobs[0].bindings["ref-0001"].candidateId, kind: "fulltext", version: null, warnings: [], blocks: [{ id: "p1", locator: "p", text: "Body" }] });
      await run.fails("agent_tool", { document: doc, state: rebound, artifact: task.artifact, name: "save_reference_assessment", params: assessment(task) }, "Source bindings changed during assessment");
      const moved = document(undefined, "moved");
      await run.fails("agent_tool", { document: moved, state: agent.state, artifact: task.artifact, name: "reference_outline", params: { sourceId: source.id, after: 0 } }, "Scholarly workspace changed");
    }
    const reply = await agent.ok(task, "save_reference_assessment", assessment(task, "ref-0001", verdict));
    assert.ok(reply.done && agent.state!.jobs[0].assessments[0].question === null && agent.state!.jobs[0].assessments[0].verdict === verdict);
  }
  run.check();
});

test("receipts: pages of actual reads with their context, stale after a source changes, and legacy quotes", async () => {
  const run = new Run();
  const agent = new Agent(run, document());
  await prepared(agent);
  agent.state!.sources[0].blocks = Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, locator: `page:${i}`, text: i === 0 ? "x".repeat(6001) : `Text ${i}\nSecond line ${i}` }));
  const task = await agent.task("assess", "l1");
  const source = task.artifact.sources[0];
  for (const ids of [["p1", "p2", "p3", "p4"], ["p5", "p6"]]) await agent.ok(task, "read_reference", { sourceId: source.id, ids }, `read ${ids}`);
  await agent.rejects(task, "read_reference", { sourceId: source.id, ids: ["p0", "zz"] }, "Read one to four existing unique blocks, at most 32000 characters", true, "a guessed block named back");
  const first = await agent.m("agent_passages", { job_id: "j1", link_id: "l1" });
  assert.ok(first.total === 6 && first.items.length === 4 && first.next === 4 && first.items[0].context[0].truncated);
  await agent.m("agent_passages", { job_id: "j1", link_id: "l1", after: 4 }, "page two");
  await agent.m("agent_passages", { job_id: "j1", link_id: "l1", after: 40 }, "past the end");
  for (const after of [-1, true, 1.5, "1", null]) await run.fails("agent_passages", { document: agent.doc, state: agent.state, job_id: "j1", link_id: "l1", after }, "Passage offset must be a nonnegative integer");
  await run.fails("agent_passages", { document: agent.doc, state: agent.state, job_id: "j1", link_id: "outside" }, "Unknown citation link");
  await run.fails("agent_passages", { document: agent.doc, state: agent.state, job_id: "j0", link_id: "l1" }, "Unknown scholarly job");
  const later = fresh(agent.state);
  later.sources[0].blocks[1].text = "Replacement text";
  later.jobs[0].bindings["ref-0001"].title = "A different candidate title";
  const old = await run.ok("agent_passages", { document: agent.doc, state: later, job_id: "j1", link_id: "l1" }, "stale receipts");
  assert.ok(old.items[0].stale && old.items[0].text.startsWith("Text 1"));
  // A long source is named by its outline tool.
  const long = fresh(agent.state);
  long.sources[0].blocks = Array.from({ length: 25 }, (_, i) => ({ id: `q${i}`, locator: `page:${i}`, text: `Q${i}`, ...(i % 5 ? {} : { kind: "table" }) }));
  agent.state = long;
  const t2 = await agent.task("assess", "l1");
  await agent.rejects(t2, "read_reference", { sourceId: t2.artifact.sources[0].id, ids: ["q1", "zz"] }, "Read one to four existing unique blocks, at most 32000 characters", true, "a long source");
  await agent.ok(t2, "reference_outline", { sourceId: t2.artifact.sources[0].id, after: 20 }, "outline of a long source");
  await agent.ok(t2, "reference_tables", { sourceId: t2.artifact.sources[0].id, after: 0 }, "tables of a long source");
  const big = fresh(agent.state);
  big.sources[0].blocks = [{ id: "b1", locator: "b", text: "가".repeat(20000) }, { id: "b2", locator: "b", text: "😀".repeat(12001) }];
  agent.state = big;
  const t3 = await agent.task("assess", "l1");
  await agent.rejects(t3, "read_reference", { sourceId: t3.artifact.sources[0].id, ids: ["b1", "b2"] }, "Read one to four existing unique blocks, at most 32000 characters", true, "over 32000 code points");
  await agent.ok(t3, "read_reference", { sourceId: t3.artifact.sources[0].id, ids: ["b2"] }, "astral text");
  run.check();
});

test("old assessments are a read-only quote fallback, not fabricated receipts; the verification view", async () => {
  const run = new Run();
  const agent = new Agent(run, document());
  await prepared(agent);
  const task = await agent.task("assess", "l1");
  const source = task.artifact.sources[0];
  await agent.ok(task, "read_reference", { sourceId: source.id, ids: ["abstract"] });
  await agent.ok(task, "save_reference_assessment", assessment(task));
  const legacy = fresh(agent.state);
  const record = legacy.jobs[0].assessments[0];
  record.coverage = [{ referenceId: "ref-0001", verdict: "partial", reason: "조건부 지지", evidence: [
    { sourceId: source.id, blockId: "abstract", quote: source.blocks[0].text },
    { sourceId: source.id, blockId: "abstract", quote: "navigation" },
    { sourceId: source.id, blockId: "abstract", quote: "navigation" },
    { sourceId: "elsewhere", blockId: "x", quote: "other" }] }];
  record.questionContract = "scholarly-progress-review-1";
  delete record.evidenceContract;
  delete record.question;
  delete legacy.jobs[0].passages;
  const rows = await run.ok("agent_passages", { document: agent.doc, state: legacy, job_id: "j1", link_id: "l1" }, "legacy quotes");
  assert.ok(rows.items[0].origin === "assessment" && rows.total === 2 && rows.items[0].quotes.length === 2);
  legacy.sources[0].blocks[0].text = "Different text now";
  await run.ok("agent_passages", { document: agent.doc, state: legacy, job_id: "j1", link_id: "l1" }, "legacy quotes, stale");
  // The view reports a partial selection and the identity facts, never semantic coverage.
  const partial = fresh(agent.state);
  partial.jobs[0].links[0].claim.quote = agent.doc.segments[1].text.slice(4);
  const view = (await run.ok("agent_passages", { document: agent.doc, state: partial, job_id: "j1", link_id: "l1" }, "a partial claim")).verification;
  assert.ok(!view.scope.fullBlockSelected && view.identities[0].verifiedFields.length === 2);
  const repeated = new Agent(run, document(["Introduction", "같은 문장 [1]. 같은 문장 [1].", "참고문헌", "[1] Smith J. Road markings. Test Journal. 2020;1:1-3. doi:10.1234/test-one"]));
  await indexed(repeated, LINK(repeated.doc, "l1", { claim: { blockId: "s1", quote: "같은 문장 [1]." } }));
  await repeated.m("agent_passages", { job_id: "j1", link_id: "l1" }, "a repeated quote, no candidates");
  const forged = fresh(partial);
  forged.jobs[0].links[0].claim.quote = "Invented";
  await run.fails("agent_passages", { document: agent.doc, state: forged, job_id: "j1", link_id: "l1" }, "Manuscript quote must match its exact source block");
  run.check();
});

test("material requests return the citation to preparation, and the reviewer's checkpoint", async () => {
  const run = new Run();
  const agent = new Agent(run, document());
  await prepared(agent);
  let task = await agent.task("assess", "l1");
  await agent.rejects(task, "request_reference_materials", { referenceIds: ["ref-0002"], summary: "x", need: "표" }, "Request materials only for unique references in this citation");
  await agent.rejects(task, "request_reference_materials", { referenceIds: ["ref-0001", "ref-0001"], summary: "x", need: "표" }, "Request materials only for unique references in this citation");
  // The schema's minItems is not enforced: an empty request is accepted (not threaded here).
  await run.ok("agent_tool", { document: agent.doc, state: agent.state, artifact: task.artifact, name: "request_reference_materials", params: { referenceIds: [], summary: "x", need: "표" } }, "an empty request");
  const asked = await agent.ok(task, "request_reference_materials", { referenceIds: ["ref-0001"], summary: "초록만 읽음", need: "표 2의 수치" });
  assert.ok(asked.done && asked.artifact.transition === "prepare" && !agent.state!.jobs[0].prepared.length);
  assert.equal((await agent.m("agent_prepare_handoff", { job_id: "j1", link_id: "l1" }, "a pending request")).ready, false);
  task = await agent.task("prepare", "l1");
  const paused = await agent.ok(task, "finish_reference_preparation", { summary: "추가 자료 없음", limits: "표 미확보" });
  const cp = paused.result.checkpoint;
  assert.equal(cp.kind, "materials");
  for (const [choice, reason, label] of [["new_task", "x", "a choice not offered"], ["use_available", " ", "a blank reason"], ["use_available", "x".repeat(4001), "a long reason"], ["defer", 5, "a reason that is not text"]] as [string, unknown, string][]) {
    await run.fails("agent_checkpoint_action", { document: agent.doc, state: agent.state, job_id: "j1", checkpoint_id: cp.id, choice, reason }, "A current checkpoint, permitted choice and reviewer reason are required", label);
  }
  await run.fails("agent_checkpoint_action", { document: agent.doc, state: agent.state, job_id: "j1", checkpoint_id: "checkpoint-9", choice: "defer", reason: "x" }, "A current checkpoint, permitted choice and reviewer reason are required");
  await run.fails("agent_resume", { document: agent.doc, state: agent.state, job_id: "j1", checkpoint_id: "checkpoint-9" }, "Checkpoint unavailable/changed; old or failed jobs cannot restart");
  await run.fails("agent_finish", { document: agent.doc, state: agent.state, job_id: "j1", status: "complete" }, "A completed job cannot skip a waiting/failed checkpoint");
  const narrowed = await agent.m("agent_checkpoint_action", { job_id: "j1", checkpoint_id: cp.id, choice: "use_available", reason: "초록 범위로 한정한다." });
  await run.fails("agent_checkpoint_action", { document: agent.doc, state: narrowed, job_id: "j1", checkpoint_id: cp.id, choice: "defer", reason: "x" }, "A current checkpoint, permitted choice and reviewer reason are required", "already resolved");
  const deferred = await agent.m("agent_checkpoint_action", { job_id: "j1", checkpoint_id: cp.id, choice: "defer", reason: "나중에 검토한다." }, "defer instead");
  const resumedDeferred = await run.ok("agent_resume", { document: agent.doc, state: deferred, job_id: "j1", checkpoint_id: cp.id }, "resume a deferral");
  await run.ok("agent_finish", { document: agent.doc, state: resumedDeferred, job_id: "j1", status: "complete" }, "complete with the citation deferred");
  await run.fails("agent_checkpoint_action", { document: agent.doc, state: agent.state, job_id: "j1", checkpoint_id: cp.id, choice: "stop", reason: "중단한다." }, "A current checkpoint, permitted choice and reviewer reason are required", "stop is not offered here");
  const stoppable = fresh(agent.state);
  stoppable.jobs[0].checkpoint.actions.push("stop");
  const stopped = await run.ok("agent_checkpoint_action", { document: agent.doc, state: stoppable, job_id: "j1", checkpoint_id: cp.id, choice: "stop", reason: "중단한다." }, "stop when offered");
  await run.fails("agent_resume", { document: agent.doc, state: stopped, job_id: "j1", checkpoint_id: cp.id }, "Checkpoint unavailable/changed; old or failed jobs cannot restart");
  agent.state = narrowed;
  const old = fresh(narrowed);
  old.jobs[0].contract = "old";
  await run.fails("agent_resume", { document: agent.doc, state: old, job_id: "j1", checkpoint_id: cp.id }, "Reference job contract changed; start a fresh job");
  await agent.apply("agent_resume", { job_id: "j1", checkpoint_id: cp.id });
  task = await agent.task("prepare", "l1");
  await agent.ok(task, "finish_reference_preparation", { summary: "초록으로 진행", limits: "표 미확보" }, "the request returned for assessment");
  task = await agent.task("assess", "l1");
  assert.equal(task.packet.phaseNotes.length > 0, true);
  await agent.ok(task, "read_reference", { sourceId: task.artifact.sources[0].id, ids: ["abstract"] });
  await agent.ok(task, "save_reference_assessment", assessment(task, "ref-0001", "unresolved"));
  run.check();
});

test("raw replies: catalogued, authorized by the task, read by code point, and every refusal", async () => {
  const run = new Run();
  const agent = new Agent(run, document());
  await prepared(agent);
  const task = await agent.task("assess", "l1");
  assert.ok(task.packet.rawResponses.length);
  const crossref = agent.state!.lookups.find((l: Obj) => l.request.provider === "crossref");
  const response = { ...crossref.response, body: CROSSREF_BODY };
  await agent.ok(task, "register_reference_components", componentPlan(task.packet.claim.claim.quote));
  const authorized = await agent.ok(task, "read_scholarly_response", { lookupId: crossref.id, offset: 0, length: 40 });
  assert.deepEqual(authorized.rawRequest, { jobId: "j1", id: crossref.id });
  const raw = (name: string, params: unknown, resp: unknown = response, artifact = task.artifact) =>
    ({ document: agent.doc, state: agent.state, artifact, name, params, response: resp, language: agent.language });
  agent.state = (await run.ok("agent_read_response", raw("read_scholarly_response", { lookupId: crossref.id, offset: 0, length: 40 }), "read 40")).state;
  for (const params of [{ lookupId: crossref.id, offset: 20, length: 16000 }, { lookupId: crossref.id, offset: CROSSREF_BODY.length, length: 1 }]) {
    const r = await run.ok("agent_read_response", raw("read_scholarly_response", params), `read ${params.offset}`);
    agent.state = r.state;
  }
  for (const params of [{ lookupId: crossref.id, query: "Road", after: 0 }, { lookupId: crossref.id, query: "\"", after: 3 }]) {
    agent.state = (await run.ok("agent_read_response", raw("search_scholarly_response", params), `search ${params.query}`)).state;
  }
  for (const [label, name, params, resp, error, correctable] of [
    ["an offset past the end", "read_scholarly_response", { lookupId: crossref.id, offset: CROSSREF_BODY.length + 1, length: 1 }, response, "Raw response offset exceeds its length", false],
    ["a zero length", "read_scholarly_response", { lookupId: crossref.id, offset: 0, length: 0 }, response, "Raw response offsets and lengths must be bounded integers", false],
    ["a boolean offset", "read_scholarly_response", { lookupId: crossref.id, offset: true, length: 1 }, response, "Raw response offsets and lengths must be bounded integers", false],
    ["a missing field", "read_scholarly_response", { lookupId: crossref.id, offset: 0 }, response, "Invalid raw response tool arguments", false],
    ["an empty query", "search_scholarly_response", { lookupId: crossref.id, query: "", after: 0 }, response, "Invalid raw response identifier or query", false],
    ["another lookup", "read_scholarly_response", { lookupId: "lookup-99", offset: 0, length: 1 }, response, "Raw response is outside this citation task", true],
    ["a changed envelope", "read_scholarly_response", { lookupId: crossref.id, offset: 0, length: 1 }, { ...response, status: 201 }, "Saved raw response envelope changed", false],
    ["a changed body", "read_scholarly_response", { lookupId: crossref.id, offset: 0, length: 1 }, { ...response, body: CROSSREF_BODY + " " }, "Saved raw response body hash changed or is unavailable", false],
    ["no body", "read_scholarly_response", { lookupId: crossref.id, offset: 0, length: 1 }, { ...crossref.response }, "Saved raw response is missing", false],
    ["not a raw tool", "read_reference", { sourceId: "x", ids: ["a"] }, response, "Invalid raw response tool arguments", false],
    ["outside the contract", "resolve_reference", {}, response, "Raw read is outside the active phase", false],
  ] as [string, string, Obj, unknown, string, boolean][]) {
    await run.fails("agent_read_response", raw(name, params, resp), error, label, correctable);
  }
  await run.fails("agent_tool", { document: agent.doc, state: agent.state, artifact: task.artifact, name: "read_scholarly_response", params: { lookupId: "lookup-99", offset: 0, length: 1 }, language: "ko" }, "Raw response is outside this citation task", "authorizing another lookup", true);
  await run.fails("agent_read_response", raw("read_scholarly_response", { lookupId: crossref.id, offset: 0, length: 1 }, response, { ...task.artifact, done: true }), "Raw read is outside the active phase", "a submitted phase");
  // In preparation the raw tools are always offered.
  const prep = await agent.task("prepare", "l1");
  agent.state = (await run.ok("agent_read_response", { ...raw("search_scholarly_response", { lookupId: crossref.id, query: "Smith", after: 0 }), artifact: prep.artifact, language: "en" }, "a raw search in preparation, en")).state;
  const index = new Agent(run, document());
  await index.start();
  const itask = await index.task("index");
  await run.fails("agent_read_response", { document: index.doc, state: index.state, artifact: itask.artifact, name: "read_scholarly_response", params: { lookupId: "lookup-1", offset: 0, length: 1 }, response }, "Raw read is outside the active phase", "the index phase");
  run.check();
});

test("reviewer decisions, choices, notes, PDFs, budget waits, finishing and a reconsideration", async () => {
  const run = new Run();
  const agent = new Agent(run, document());
  await prepared(agent);
  const task = await agent.task("assess", "l1");
  await agent.ok(task, "read_reference", { sourceId: task.artifact.sources[0].id, ids: ["abstract"] });
  await agent.ok(task, "save_reference_assessment", assessment(task));
  const doc = agent.doc;
  for (const [id, status, reason] of [["assessment-9", "adopt", "x"], ["assessment-1", "accept", "x"], ["assessment-1", "adopt", " "], ["assessment-1", "reject", "x".repeat(20001)], ["assessment-1", "adopt", null]] as [string, string, unknown][]) {
    await run.fails("agent_decide", { document: doc, state: agent.state, job_id: "j1", assessment_id: id, status, reason }, "An existing assessment and explicit reviewer reason are required");
  }
  await agent.apply("agent_decide", { job_id: "j1", assessment_id: "assessment-1", status: "adopt", reason: "읽은 범위에서 채택" });
  await agent.apply("agent_decide", { job_id: "j1", assessment_id: "assessment-1", status: "reject", reason: "다시 보니 기각" }, "reject later");
  for (const [label, extra] of [["reason", { reason: "" }], ["referenceId", { pdf: { ...pdf(), referenceId: "ref-0002" } }], ["blocks", { pdf: { ...pdf(), blocks: [] } }]] as [string, Obj][]) {
    await run.fails("agent_attach_pdf", { document: doc, state: agent.state, job_id: "j1", reference_id: "ref-0001", pdf: pdf(), reason: "표지 제목·저자 대조", ...extra }, "Confirm this attached PDF identity with a reason", label);
  }
  await run.fails("agent_attach_pdf", { document: doc, state: agent.state, job_id: "j1", reference_id: "ref-0009", pdf: pdf(), reason: "x" }, "Unknown reference");
  await agent.apply("agent_attach_pdf", { job_id: "j1", reference_id: "ref-0001", pdf: pdf(), reason: "표지 제목·저자 대조" });
  assert.ok(agent.state!.jobs[0].assessments[0].stale);
  await run.fails("agent_decide", { document: doc, state: agent.state, job_id: "j1", assessment_id: "assessment-1", status: "adopt", reason: "old" }, "Source binding changed; reassessment required");
  await agent.apply("agent_attach_pdf", { job_id: "j1", reference_id: "ref-0001", pdf: pdf(), reason: "같은 PDF" }, "the same PDF again");
  await agent.apply("agent_attach_pdf", { job_id: "j1", reference_id: "ref-0002", pdf: { ...pdf(), id: "pdf2", referenceId: "ref-0002" }, reason: "다른 문헌" }, "a PDF without a binding");
  for (const text of ["", "  ", 1, "x".repeat(20001)]) await run.fails("agent_note", { document: doc, state: agent.state, job_id: "j1", link_id: "l1", text }, "A nonempty reviewer note up to 20000 characters is required");
  await run.fails("agent_note", { document: doc, state: agent.state, job_id: "j1", link_id: "outside", text: "note" }, "Unknown citation link");
  await agent.apply("agent_note", { job_id: "j1", link_id: "l1", text: "근거를 먼저 읽고 판단한다." });
  await agent.apply("agent_note", { job_id: "j1", link_id: "l1", text: "불안 효과는 아직 확인하지 못했다." }, "a second note");
  // Budget waits and their checkpoint.
  for (const [stage, link, error] of [["report", "l1", "Only an active current-contract job can wait"], ["assess", "l9", "Unknown citation link"]] as [string, string, string][]) {
    await run.fails("agent_wait", { document: doc, state: agent.state, job_id: "j1", stage, link_id: link }, error);
  }
  const noFlow = fresh(agent.state);
  delete noFlow.jobs[0].flow;
  await run.fails("agent_wait", { document: doc, state: noFlow, job_id: "j1", stage: "index" }, "Only an active current-contract job can wait");
  const waiting = await agent.m("agent_wait", { job_id: "j1", stage: "assess", link_id: "l1" });
  const budget = waiting.jobs[0].checkpoint;
  assert.deepEqual(budget.actions, ["new_task", "stop"]);
  await run.ok("agent_wait", { document: doc, state: agent.state, job_id: "j1", stage: "index" }, "a wait without a link");
  await run.fails("agent_resume", { document: doc, state: waiting, job_id: "j1", checkpoint_id: budget.id }, "Budget exhausted; a separately approved new task is required");
  await run.fails("agent_wait", { document: doc, state: waiting, job_id: "j1", stage: "assess" }, "Only an active current-contract job can wait");
  await run.ok("agent_checkpoint_action", { document: doc, state: waiting, job_id: "j1", checkpoint_id: budget.id, choice: "stop", reason: "예산 소진" }, "stop at the budget");
  // Finishing, then a reconsideration of the citation in a new job.
  await run.fails("agent_finish", { document: doc, state: agent.state, job_id: "j9", status: "failed" }, "Unknown scholarly job");
  await agent.apply("agent_finish", { job_id: "j1", status: "complete" });
  await run.fails("agent_finish", { document: doc, state: agent.state, job_id: "j1", status: "complete" }, "A completed job cannot skip a waiting/failed checkpoint");
  await run.fails("agent_task", { document: doc, state: agent.state, job_id: "j1", stage: "assess", link_id: "l1" }, "Scholarly job is not active");
  await agent.start("j2", { prior_job: "j1", link_id: "l1", reason: "범위를 다시 확인" });
  const j2 = agent.state!.jobs[1];
  assert.ok(j2.indexFinished && j2.inheritedCandidates.length === 1 && j2.scopeOverrides);
  const again = await agent.task("assess", "l1", "j2");
  assert.ok(again.artifact.read.length === 0 && again.packet.reviewerReason === "범위를 다시 확인" && again.artifact.sources[0].kind === "uploaded_pdf");
  await agent.ok(again, "read_reference", { sourceId: again.artifact.sources[0].id, ids: ["page1"] });
  await agent.ok(again, "save_reference_assessment", assessment(again));
  // The inherited candidate's sources in the new job: its own lookups, the inherited copy updated.
  const prep = await agent.task("prepare", "l1", "j2");
  const inherited = await agent.ok(prep, "get_reference_sources", { candidateId: j2.inheritedCandidates[0].id }, "an inherited candidate's sources");
  if (inherited.request) {
    await agent.lookup(inherited.request.id, { outcome: "complete", status: 200, body: JSON.stringify({ hitCount: 1, resultList: { result: [{ source: "MED", id: "1001",
      pmcid: "PMC1001", title: "Road markings", authorString: "Smith J", pubYear: "2020", doi: "10.1234/test-one", abstractText: "Signs helped navigation in one setting." }] } }) }, "the inherited candidate enriched");
  }
  assert.equal(agent.state!.jobs[1].inheritedCandidates[0].pmcid, "PMC1001");
  await agent.apply("agent_choose", { job_id: "j2", candidate_id: j2.inheritedCandidates[0].id, reason: "이전 후보를 다시 선택" }, "an inherited candidate chosen");
  await agent.m("agent_prepare_handoff", { job_id: "j2", link_id: "l1" }, "handoff in the reconsideration");
  await agent.apply("agent_finish", { job_id: "j2", status: "stopped", error: null }, "stopped with a null error");
  run.check();
});

const pdf = () => ({ id: "pdf1", sha256: "a".repeat(64), referenceId: "ref-0001", warnings: ["Images are not parsed."],
  blocks: [{ id: "page1", locator: "page:1", text: "Original article text.\nSecond line of the article." }] });

test("an empty source registry: no read tools, an unresolved verdict only; a historical flow; a reconsideration without sources", async () => {
  const run = new Run();
  const agent = new Agent(run, document());
  await indexed(agent, LINK(document(), "l1", { referenceIds: ["ref-0001", "ref-0002"] }));
  delete agent.state!.jobs[0].flow; // Historical unresolved source contract remains readable.
  let task = await agent.task("prepare", "l1");
  await agent.ok(task, "finish_reference_preparation", { summary: "확보한 자료 없음", limits: "내용은 확인하지 못했다." });
  task = await agent.task("assess", "l1");
  assert.deepEqual(task.packet.sources, []);
  assert.equal(task.contract.tools.length, 3);
  const plan = await agent.ok(task, "register_reference_components", componentPlan(agent.state!.jobs[0].links[0].claim.quote));
  const params = { question: null, reason: "출처 미확보", limits: "실재성 판정 아님",
    components: [{ componentId: plan.result.componentPlan.dimensions[0].id, verdict: "unresolved", reason: "출처 미확보", evidence: [] }] };
  await agent.rejects(task, "save_reference_assessment", { ...params, components: [{ ...params.components[0], verdict: "supported" }] }, "Unknown tool value");
  await agent.rejects(task, "save_reference_assessment", { ...params, components: [] }, "Assess every frozen component exactly once");
  const saved = await agent.ok(task, "save_reference_assessment", params);
  assert.ok(saved.done && agent.state!.jobs[0].assessments[0].verdict === "unresolved");
  await agent.m("agent_passages", { job_id: "j1", link_id: "l1" }, "no receipts, no candidates");
  await agent.apply("agent_finish", { job_id: "j1", status: "complete" });
  await agent.start("j2", { prior_job: "j1", link_id: "l1" });
  await agent.task("prepare", "l1", "j2");
  // A reconsideration of a citation with an attached PDF and no candidate.
  const b = new Agent(run, document());
  await indexed(b);
  await b.apply("agent_attach_pdf", { job_id: "j1", reference_id: "ref-0001", pdf: pdf(), reason: "직접 첨부" });
  await b.apply("agent_finish", { job_id: "j1", status: "failed", error: "중단" });
  await b.start("j2", { prior_job: "j1", link_id: "l1", reason: "PDF로 재검토" });
  assert.deepEqual(b.state!.jobs[1].prepared, ["l1"]);
  const pdfTask = await b.task("assess", "l1", "j2");
  await b.ok(pdfTask, "read_reference", { sourceId: pdfTask.artifact.sources[0].id, ids: ["page1"] });
  await b.ok(pdfTask, "save_reference_assessment", assessment(pdfTask, "ref-0001", "supported"));
  await run.fails("agent_start", { document: b.doc, state: b.state, job_id: "j3", entries: entries(b.doc), prior_job: "j1", link_id: "l1", reason: 5 }, "Invalid reviewer reason");
  run.check();
});

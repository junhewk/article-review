/**
 * Stage 6b against the Python core: reference_agent's start, index and preparation (with the
 * scholarly lookups stubbed on both sides, and the requests each makes compared), here and in
 * crp_core. Each trajectory threads the decoded replies step by step, as the router does.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Agent, CROSSREF_BODY, LINK, ROAD, Run, document, entries, indexed, last, noNetwork, prepared, restoreNetwork, text, type Obj } from "./reference-agent-harness.ts";
import path from "node:path";
import * as ra from "./reference-agent.ts";
import { HOST_TEXT_EN, COMPONENT_INSTRUCTION, SELECTION_INSTRUCTION, methods } from "./reference-agent.ts";
import { python, repo } from "./oracle.ts";
import { fresh } from "./python-values.ts";

before(noNetwork);
after(restoreNetwork);

test("the methods table lists the sidecar's 18 agent methods with Python's parameters, and the two added since", () => {
  assert.deepEqual(Object.keys(methods), ["agent_start", "agent_task", "agent_tool", "agent_fetch", "agent_lookup_result", "agent_finish",
    "agent_decide", "agent_choose", "agent_attach_pdf", "agent_index_handoff", "agent_passages", "agent_note", "agent_read_response",
    "agent_leave_unchecked", "agent_close_index",
    "agent_wait", "agent_resume", "agent_checkpoint_action", "agent_progress", "agent_prepare_handoff", "agent_meaning_decision"]);
  // Protocol 90 adds an explicit opt-in policy; omitted policy still follows recorded legacy jobs.
  assert.deepEqual(methods.agent_start.params, ["document", "state", "job_id", "entries", "prior_job", "link_id", "reason", "concern_policy"]);
  assert.ok(HOST_TEXT_EN[COMPONENT_INSTRUCTION].startsWith("If there is no plan") && HOST_TEXT_EN[SELECTION_INSTRUCTION].startsWith("Choose only"));
});

test("the host texts, prompts and objectives are Python's, byte for byte", () => {
  const script = "import json, sys; sys.path.insert(0, sys.argv[1]); from crp_core import reference_agent as a; "
    + "print(json.dumps([a.HOST_TEXT_EN, a.COMPONENT_INSTRUCTION, a.SELECTION_INSTRUCTION, a.SYSTEM, a.SYSTEM_EN, a.OBJECTIVES, a.OBJECTIVES_EN, a.VERSION, a.CONTRACT, a.INDEX_LINK_LIMIT], ensure_ascii=False))";
  const theirs = python(["-c", script, path.join(repo, "core", "src")]).trim();
  assert.equal(text([HOST_TEXT_EN, COMPONENT_INSTRUCTION, SELECTION_INSTRUCTION, ra.SYSTEM, ra.SYSTEM_EN, ra.OBJECTIVES, ra.OBJECTIVES_EN, ra.VERSION, ra.CONTRACT, ra.INDEX_LINK_LIMIT]), theirs);
});

test("agent_start: a fresh job, and every refusal", async () => {
  const run = new Run(), doc = document();
  const agent = new Agent(run, doc);
  const state = await agent.start();
  assert.equal(state.jobs[0].status, "running");
  const kw = (o: Obj) => ({ document: doc, state, job_id: "j2", entries: entries(doc), ...o });
  await run.fails("agent_start", kw({ document: document(undefined, "moved") }), "Scholarly workspace changed");
  await run.fails("agent_start", kw({ state: { ...state, version: "old" } }), "Scholarly workspace changed");
  await run.fails("agent_start", kw({ job_id: "j1" }), "This scholarly job already exists; no restart");
  await run.fails("agent_start", kw({ entries: entries(doc).slice(1) }), "Bibliography changed from native source");
  await run.fails("agent_start", kw({ entries: [{ ...entries(doc)[0], text: "Invented" }, entries(doc)[1]] }), "Bibliography changed from native source");
  await run.fails("agent_start", kw({ reason: 5 }), "Invalid reviewer reason");
  await run.fails("agent_start", kw({ reason: "x".repeat(20001) }), "Invalid reviewer reason");
  await run.ok("agent_start", kw({ reason: "😀".repeat(20000) }), "a reason of 20000 code points");
  await run.fails("agent_start", kw({ prior_job: "j1" }), "A reconsideration needs both prior job and link");
  await run.fails("agent_start", kw({ link_id: "l1" }), "A reconsideration needs both prior job and link");
  await run.fails("agent_start", kw({ prior_job: "j9", link_id: "l1" }), "Unknown scholarly job");
  await run.fails("agent_start", kw({ prior_job: "j1", link_id: "l9" }), "Unknown citation link");
  await run.ok("agent_start", { document: doc, state: null, job_id: 7, entries: entries(doc), reason: "" }, "a numeric job id");
  await run.fails("agent_start", kw({ state: { ...state, jobs: [{}] } }), null, "a job without an id");
  // No reference list: nothing to link.
  const bare = document(doc.segments.slice(0, 2).map((s: Obj) => s.text));
  await run.fails("agent_start", { document: bare, state: null, job_id: "j1", entries: [] }, "No reference list or notes citing works were recognized in this manuscript; the citation review needs one");
  run.check();
});

test("index: the task in ko and en, outline, reading, proposals and finish", async () => {
  const run = new Run();
  for (const language of ["ko", "en"]) {
    const doc = document();
    const agent = new Agent(run, doc, language);
    await agent.start();
    const task = await agent.task("index");
    assert.equal(task.packet.sources[0].kind, "manuscript");
    assert.deepEqual(task.contract.tools.map((t: Obj) => t.name), ["reference_outline", "read_reference", "search_reference", "reference_tables", "search_reference_page", "propose_reference_link", "finish_reference_task"]);
    const entry = task.packet.sources[0].entrypoint;
    const outline = await agent.ok(task, entry.tool, entry.arguments);
    assert.deepEqual(task.artifact.read, []);
    await agent.ok(task, "reference_outline", { sourceId: "manuscript", after: 3 }, "outline after 3");
    await agent.ok(task, "reference_outline", { sourceId: "manuscript", after: 99 }, "outline past the end");
    await agent.rejects(task, "reference_outline", { sourceId: "manuscript", after: -1 }, "Invalid outline offset");
    await agent.rejects(task, "reference_outline", { sourceId: "manuscript", after: true }, "Outline needs sourceId and integer offset");
    await agent.rejects(task, "reference_outline", { sourceId: "manuscript", after: 1.5 }, "Outline needs sourceId and integer offset");
    await agent.rejects(task, "reference_outline", { sourceId: "manuscript" }, "Outline needs sourceId and integer offset");
    await agent.rejects(task, "reference_outline", { sourceId: "manuscript", after: 0, extra: 1 }, "Outline needs sourceId and integer offset");
    await agent.rejects(task, "reference_outline", ["sourceId", "after"], null, false, "outline with a list");
    for (const wrong of ["ref-0001", "10.1234/test-one", "../manuscript"]) await agent.rejects(task, "reference_outline", { sourceId: wrong, after: 0 }, "Unknown tool value");
    await agent.ok(task, "search_reference", { sourceId: "manuscript", query: "길찾기" });
    await agent.ok(task, "search_reference_page", { sourceId: "manuscript", query: "test", after: 0 });
    await agent.ok(task, "reference_tables", { sourceId: "manuscript", after: 0 });
    await agent.rejects(task, "reference_tables", { sourceId: "manuscript", after: -2 }, "Invalid source navigation cursor");
    await agent.rejects(task, "search_reference", { sourceId: "manuscript", query: " " }, "Missing or oversized text");
    const ids = outline.result.blocks.slice(0, 4).map((b: Obj) => b.id);
    await agent.rejects(task, "read_reference", { sourceId: "manuscript", ids: ["missing", "s1"] }, "Read one to four existing unique blocks, at most 32000 characters", true);
    await agent.rejects(task, "read_reference", { sourceId: "manuscript", ids: ["s1", "s1"] }, "Read one to four existing unique blocks, at most 32000 characters", true);
    await agent.rejects(task, "read_reference", { sourceId: "manuscript", ids: [] }, "Read one to four existing unique blocks, at most 32000 characters", true);
    await agent.rejects(task, "read_reference", { sourceId: "manuscript", ids: ["s0", "s1", "s2", "s3", "s4"] }, "Tool array too large");
    // Proposing before reading is corrected.
    await agent.rejects(task, "propose_reference_link", LINK(doc), "Read the actual manuscript sentence first", true);
    await agent.ok(task, "read_reference", { sourceId: "manuscript", ids }, "read four");
    await agent.ok(task, "read_reference", { sourceId: "manuscript", ids: ["s1"] }, "read again");
    await agent.rejects(task, "propose_reference_link", LINK(doc, "l1", { claim: { blockId: "s1", quote: "Invented claim" } }), "Manuscript quote must match its exact source block");
    await agent.rejects(task, "propose_reference_link", LINK(doc, "l1", { referenceIds: [] }), "Choose unique reference IDs");
    await agent.rejects(task, "propose_reference_link", LINK(doc, "l1", { referenceIds: ["ref-0001", "ref-0001"] }), "Choose unique reference IDs");
    await agent.rejects(task, "propose_reference_link", LINK(doc, "l1", { referenceIds: ["s4", "ref-0002", "10.1234/test-one"] }), "Unknown reference", true);
    await agent.rejects(task, "propose_reference_link", LINK(doc, "l1", { priority: "urgent" }), "Unknown tool value");
    await agent.rejects(task, "propose_reference_link", { ...LINK(doc), extra: 1 }, "Unexpected tool fields");
    await agent.ok(task, "propose_reference_link", LINK(doc, "l1", { referenceIds: ["ref-0001", "ref-0002"] }));
    await agent.rejects(task, "propose_reference_link", LINK(doc), "Duplicate citation link ID");
    await agent.rejects(task, "resolve_reference", ROAD, "Tool is outside this phase");
    await agent.rejects(task, "read_scholarly_response", { lookupId: "lookup-1", offset: 0, length: 10 }, "Tool is outside this phase");
    await agent.m("agent_index_handoff", { artifact: task.artifact, language }, "handoff before capacity");
    await agent.rejects(task, "finish_reference_task", { summary: "", limits: "x" }, "Missing or oversized text");
    const done = await agent.ok(task, "finish_reference_task", { summary: "인용 하나", limits: "전체 아님" });
    assert.equal(done.done, true);
    await agent.rejects(task, "read_reference", { sourceId: "manuscript", ids: ["s1"] }, "Phase already submitted");
    await run.fails("agent_task", { document: doc, state: agent.state, job_id: "j1", stage: "index", language }, "Index phase already finished");
    await run.fails("agent_index_handoff", { document: doc, state: agent.state, artifact: { ...task.artifact, done: false }, language }, "Index phase already finished; no repeat handoff");
    await run.fails("agent_task", { document: doc, state: agent.state, job_id: "j1", stage: "report", language }, "Scholarly job is not active");
    await run.fails("agent_task", { document: doc, state: agent.state, job_id: "j9", stage: "index", language }, "Unknown scholarly job");
    const old = fresh(agent.state);
    old.jobs[0].contract = "scholarly-progress-review-1";
    await run.fails("agent_task", { document: doc, state: old, job_id: "j1", stage: "prepare", link_id: "l1", language }, "Reference job contract changed; start a fresh job");
    await run.fails("agent_task", { document: doc, state: agent.state, job_id: "j1", stage: "prepare", link_id: "l9", language }, "Unknown citation link");
    await run.fails("agent_task", { document: doc, state: agent.state, job_id: "j1", stage: "assess", link_id: "l1", language }, "Prepare sources in a separate phase first");
  }
  await run.fails("agent_task", { document: document(), state: (await new Agent(run, document()).start()), job_id: "j1", stage: "index", language: "fr" }, "unsupported review language 'fr'");
  run.check();
});

test("index capacity: twelve admitted, the rest deferred, sealed at the host boundary", async () => {
  const run = new Run();
  for (const count of [12, 14]) {
    const quotes = Array.from({ length: count }, (_, i) => `합성 조건 ${i}에서 표지는 길찾기를 돕는다 [1].`);
    const doc = document();
    doc.segments[1].text = quotes.join(" ");
    const agent = new Agent(run, doc);
    await agent.start();
    const task = await agent.task("index");
    await agent.ok(task, "read_reference", { sourceId: "manuscript", ids: ["s1"] });
    const link = (i: number, quote: string) => ({ id: `l${i}`, claim: { blockId: "s1", quote }, referenceIds: ["ref-0001"], priority: "normal", reason: "합성 인용 대조" });
    for (const [i, quote] of quotes.entries()) {
      const reply = await agent.ok(task, "propose_reference_link", link(i, quote), `propose ${i}`);
      assert.ok((i < 12 ? "saved" : "deferred") in reply.result);
      if (i < 11) assert.deepEqual(await agent.m("agent_index_handoff", { artifact: task.artifact }, `handoff ${i}`), { closed: false });
    }
    // Admitted and deferred ids stay unique; a forged or unread one is refused.
    for (const i of [0, 12].filter(i => i < count)) await agent.rejects(task, "propose_reference_link", link(i, quotes[i]), "Duplicate citation link ID");
    await agent.rejects(task, "propose_reference_link", link(20, "NOT A SOURCE QUOTE"), "Manuscript quote must match its exact source block");
    await agent.rejects(task, "propose_reference_link", { ...link(20, quotes[0]), claim: { blockId: "s0", quote: "Introduction" } }, "Read the actual manuscript sentence first", true);
    const sealed = await agent.m("agent_index_handoff", { artifact: task.artifact }, "handoff at capacity");
    assert.ok(sealed.closed && sealed.artifact.done && sealed.state.jobs[0].indexStop === "capacity");
    await agent.m("agent_index_handoff", { artifact: task.artifact, language: "en" }, "handoff at capacity in en");
    await run.fails("agent_index_handoff", { document: doc, state: sealed.state, artifact: sealed.artifact }, "Index phase already finished; no repeat handoff");
    const over = fresh(agent.state);
    over.jobs[0].links.push({ ...over.jobs[0].links[0], id: "extra" });
    await run.fails("agent_index_handoff", { document: doc, state: over, artifact: task.artifact }, "Stored index exceeds capacity; no automatic repair");
    // finish_reference_task at capacity records it as the stop.
    await agent.ok(task, "finish_reference_task", { summary: "배치", limits: "일부" }, "finish at capacity");
    agent.state = sealed.state;
    await agent.task("prepare", "l0");
  }
  // A failed job keeps its reads and cannot hand off.
  const doc = document();
  const agent = new Agent(run, doc);
  await agent.start();
  const task = await agent.task("index");
  await agent.ok(task, "read_reference", { sourceId: "manuscript", ids: ["s1"] });
  await agent.apply("agent_finish", { job_id: "j1", status: "failed", error: "Synthetic failure" });
  await run.fails("agent_index_handoff", { document: doc, state: agent.state, artifact: task.artifact }, "Only an active index phase can hand off a batch");
  await run.fails("agent_index_handoff", { document: doc, state: agent.state, artifact: { ...task.artifact, stage: "prepare" } }, "Only an active index phase can hand off a batch");
  run.check();
});

test("a notes-only manuscript links a sentence to the work its note names", async () => {
  const run = new Run();
  const texts: [string, string][] = [["heading", "Introduction"], ["paragraph", "표지는 길찾기를 돕는다.[^1] 효과는 다르다.[^2]"],
    ["footnote", "Smith J, Road markings, Test Journal 1 (2020): 1-3."], ["footnote", "Ibid., 2."]];
  const doc = { sha256: "synthetic-notes", segments: texts.map(([kind, t], i) => ({ segment_id: `s${i}`, locator: kind === "footnote" ? `footnote:${i - 1}` : `p:${i}`, kind, text: t })) };
  const agent = new Agent(run, doc);
  await agent.start();
  const task = await agent.task("index");
  assert.deepEqual(task.packet.entries[0].noteMarkers, ["[^1]", "[^2]"]);
  await agent.ok(task, "read_reference", { sourceId: "manuscript", ids: ["s1"] });
  await agent.ok(task, "propose_reference_link", { id: "l1", claim: { blockId: "s1", quote: "효과는 다르다.[^2]" }, referenceIds: ["ref-0001"], priority: "normal", reason: "각주가 가리키는 문헌" });
  run.check();
});

test("preparation: lookups reserved once, results, the checkpoint and the reviewer's narrowing", async () => {
  const run = new Run();
  const agent = new Agent(run, document());
  await prepared(agent);
  const job = agent.state!.jobs[0];
  assert.deepEqual(job.prepared, ["l1"]);
  assert.equal(job.bindings["ref-0001"].status, "machine_match");
  await agent.task("prepare", "l1");
  const task = await agent.task("assess", "l1");
  assert.equal(task.packet.sources[0].kind, "abstract");
  await agent.m("agent_prepare_handoff", { job_id: "j1", link_id: "l1" }, "handoff when prepared");
  // A host handoff reuses ready sources without model reads.
  const unprepared = fresh(agent.state);
  unprepared.jobs[0].prepared = [];
  const handed = await run.ok("agent_prepare_handoff", { document: agent.doc, state: unprepared, job_id: "j1", link_id: "l1" });
  assert.ok(handed.ready && handed.changed && handed.result.actor === "host");
  await run.ok("agent_task", { document: agent.doc, state: handed.state, job_id: "j1", stage: "assess", link_id: "l1", language: "en" });
  const pending = fresh(unprepared);
  pending.jobs[0].materialRequests = [{ linkId: "l1", referenceIds: ["ref-0001"], returnedForAssessment: false }];
  assert.equal((await run.ok("agent_prepare_handoff", { document: agent.doc, state: pending, job_id: "j1", link_id: "l1" })).ready, false);
  const inactive = fresh(unprepared);
  inactive.jobs[0].indexFinished = false;
  await run.fails("agent_prepare_handoff", { document: agent.doc, state: inactive, job_id: "j1", link_id: "l1" }, "Source handoff needs an active indexed current-contract job");
  await run.fails("agent_prepare_handoff", { document: agent.doc, state: unprepared, job_id: "j1", link_id: "l9" }, "Unknown citation link");
  run.check();
  // Before identification nothing is ready.
  const fresh2 = new Agent(run, document());
  await indexed(fresh2);
  assert.equal((await fresh2.m("agent_prepare_handoff", { job_id: "j1", link_id: "l1" })).ready, false);
  run.check();
});

test("resolve_reference: field checks, plans in turn, no repeat, the network limit and a failed parse", async () => {
  const run = new Run();
  const agent = new Agent(run, document());
  await indexed(agent, LINK(agent.doc, "l1", { referenceIds: ["ref-0001", "ref-0002"] }));
  const task = await agent.task("prepare", "l1");
  assert.ok(task.contract.tools.some((t: Obj) => t.name === "read_scholarly_response"));
  await agent.rejects(task, "resolve_reference", { ...ROAD, extra: "" }, "Unexpected bibliographic fields");
  await agent.rejects(task, "resolve_reference", { referenceId: "ref-0001", title: "x" }, "Unexpected bibliographic fields");
  await agent.rejects(task, "resolve_reference", { ...ROAD, year: "20200" }, "Invalid bibliographic field");
  await agent.rejects(task, "resolve_reference", { ...ROAD, author: 5 }, "Invalid bibliographic field");
  await agent.rejects(task, "resolve_reference", { ...ROAD, referenceId: "" }, "Missing or oversized text");
  const outside = await agent.rejects(task, "resolve_reference", { ...ROAD, referenceId: "ref-0003" }, "Reference is outside this fixed citation", true);
  assert.deepEqual(JSON.parse(outside.details!), { referenceIds: ["ref-0001", "ref-0002"] }, "the reply names the citation's own references");
  run.diverged(["ReviewError", "Reference is outside this fixed citation"], "a wrong id in resolve_reference is correctable since the citation fix");
  await agent.rejects(task, "resolve_reference", { ...ROAD, title: "Secret manuscript sentence" }, "Bibliographic fields must be exact substrings of this saved reference; title is not. Copy it from the entry's text.", true);
  await agent.rejects(task, "get_reference_sources", { candidateId: "candidate-x" }, "Unknown source candidate");
  const first = await agent.ok(task, "resolve_reference", ROAD);
  assert.equal(agent.state!.jobs[0].networkCount, 1);
  const tampered = fresh(agent.state);
  tampered.lookups[0].request.url = "https://outside.invalid/private";
  await run.fails("agent_fetch", { document: agent.doc, state: tampered, lookup_id: first.request.id }, "Scholarly request differs from its allowed operation");
  const stopped = fresh(agent.state);
  stopped.jobs[0].status = "stopped";
  await run.fails("agent_fetch", { document: agent.doc, state: stopped, lookup_id: first.request.id }, "Scholarly request differs from its allowed operation");
  const over = fresh(agent.state);
  over.jobs[0].networkCount = 41;
  await run.fails("agent_fetch", { document: agent.doc, state: over, lookup_id: first.request.id }, "Scholarly request differs from its allowed operation");
  await run.fails("agent_fetch", { document: agent.doc, state: agent.state, lookup_id: "lookup-9" }, "Lookup already attempted; no retry");
  await run.fails("agent_lookup_result", { document: agent.doc, state: agent.state, lookup_id: "lookup-9", response: { outcome: "complete", body: "" } }, "Lookup already attempted; no retry");
  await agent.lookup(first.request.id, { outcome: "http_error", status: 404, body: "Not found" });
  await run.fails("agent_fetch", { document: agent.doc, state: agent.state, lookup_id: first.request.id }, "Lookup already attempted; no retry");
  const second = await agent.ok(task, "resolve_reference", ROAD, "the next fixed path");
  assert.notEqual(second.request.request.url, first.request.request.url);
  await agent.lookup(second.request.id, { outcome: "complete", body: "<html>bad</html>" }, "an HTML body");
  assert.equal(last(agent.state!.lookups).status, "response_contract_error");
  // No bibliographic fields: the DOI plan; then the second reference, then the limit.
  await agent.ok(task, "resolve_reference", { referenceId: "ref-0002", title: "", author: "", year: "" }, "DOI only");
  await agent.ok(task, "resolve_reference", { referenceId: "ref-0002", title: "Navigation", author: "Jones K. Navigation", year: "2021" }, "author spanning the title");
  const full = fresh(agent.state);
  full.jobs[0].networkCount = 40;
  agent.state = full;
  const limited = await agent.ok(task, "resolve_reference", ROAD, "at the network limit");
  assert.ok(limited.request === null && limited.result.limit);
  await agent.progress();
  await agent.progress("l1");
  await run.fails("agent_progress", { document: agent.doc, state: agent.state, job_id: "j1", link_id: "l9" }, "Unknown citation link");
  await agent.m("agent_progress", { job_id: "j1", link_id: "l1", language: "en" }, "progress en");
  await run.fails("agent_finish", { document: agent.doc, state: agent.state, job_id: "j1", status: "complete" }, "A completed job must finish each proposed citation comparison");
  await run.fails("agent_finish", { document: agent.doc, state: agent.state, job_id: "j1", status: "paused" }, "Invalid job status");
  await agent.m("agent_finish", { job_id: "j1", status: "failed", error: { reason: "x".repeat(5000) } }, "a failure with a dict error");
  run.check();
});

test("agent_fetch sends the reserved fixed request once, through the stubbed transport", async () => {
  const run = new Run();
  const agent = new Agent(run, document());
  await indexed(agent);
  const task = await agent.task("prepare", "l1");
  const reply = await agent.ok(task, "resolve_reference", ROAD);
  const url = reply.request.request.url;
  const fetched = await run.ok("agent_fetch", { document: agent.doc, state: agent.state, lookup_id: reply.request.id }, "fetch crossref", { httpx: { [url]: { body: CROSSREF_BODY, headers: { "content-type": "application/json" } } } });
  assert.equal(fetched.outcome, "complete");
  await agent.lookup(reply.request.id, fetched);
  const cid = agent.state!.lookups[0].candidates[0].id;
  const sources = await agent.ok(task, "get_reference_sources", { candidateId: cid });
  const europepmc = sources.request.request.url;
  const blocked = await run.ok("agent_fetch", { document: agent.doc, state: agent.state, lookup_id: sources.request.id }, "fetch rate limited", { httpx: { [europepmc]: { status: 429, body: "slow down" } } });
  assert.equal(blocked.outcome, "rate_limited");
  await agent.lookup(sources.request.id, blocked);
  const next = await agent.ok(task, "get_reference_sources", { candidateId: cid }, "unpaywall next");
  const unpaywall = next.request.request.url;
  await run.ok("agent_fetch", { document: agent.doc, state: agent.state, lookup_id: next.request.id }, "unpaywall without an email", { httpx: {} });
  const oa = await run.ok("agent_fetch", { document: agent.doc, state: agent.state, lookup_id: next.request.id }, "unpaywall with an email",
    { httpx: { [unpaywall + "?email=reviewer%40example.org"]: { json: { doi: "10.1234/test-one", is_oa: true, oa_locations: [{ url_for_pdf: "https://publisher.invalid/full.pdf", version: "submittedVersion" }] } } }, env: { UNPAYWALL_EMAIL: "reviewer@example.org" } });
  await agent.lookup(next.request.id, oa, "OA locations");
  assert.equal(last(agent.state!.lookups).locations[0].access, "external_location_requires_approval");
  await agent.ok(task, "get_reference_sources", { candidateId: cid }, "sources listed with locations");
  run.check();
});

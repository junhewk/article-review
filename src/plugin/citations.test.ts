import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import * as s from "../core/scholarly.ts";
import { CROSSREF_BODY, ROAD } from "../core/reference-agent-harness.ts";
import { ToolError } from "./common.ts";
import { Server } from "./server.ts";
import { openSource } from "./workspace.ts";

const CLAIM = "표지 개선은 길찾기를 돕지만 효과는 대상과 환경에 따라 다르다 [1].";
const MANUSCRIPT = ["Introduction", CLAIM, "## 참고문헌",
  "[1] Smith J. Road markings. Test Journal. 2020;1:1-3. doi:10.1234/test-one",
  "[2] Jones K. Navigation. Test Journal. 2021;2:4-6. doi:10.1234/test-two"].join("\n\n");

const requests: string[] = [];
before(() => {
  // Every request is answered here: Crossref's record for ref-0001, a rate limit for everything else.
  s.setScholarlyFetch((async (url: string | URL | Request) => {
    requests.push(String(url));
    const body = String(url).startsWith("https://api.crossref.org/works/10.1234%2Ftest-one") ? CROSSREF_BODY : "blocked";
    return new Response(body, { status: body === "blocked" ? 429 : 200 });
  }) as s.Fetch);
  let t = 1000;
  s.setScholarlyClock({ now: () => t, sleep: async x => { t += x; }, timer: () => () => undefined }, {});
  s.setScholarlyEnv({});
});
after(() => { s.setScholarlyFetch(null); s.setScholarlyClock(null); s.setScholarlyEnv(null); });

const rejected = async (promise: Promise<unknown>) => {
  try { await promise; } catch (error) { assert.ok(error instanceof ToolError, String(error)); return error.payload; }
  assert.fail("expected a rejection");
};

test("a citation check: index, prepare with server-side lookups, a checkpoint answered, and a report", async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articlereviewer-citations-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "note.md");
  fs.writeFileSync(file, MANUSCRIPT);
  const claimBlock = (await openSource(file)).segments.find(b => b.text === CLAIM)!.segment_id;
  const server = new Server({ cwd: root });
  const { work_dir } = await server.call("open_source", { path: file });
  const start = await server.call("citations_start", { work_dir, language: "en" });
  const dir = start.citations_dir;
  assert.match(start.next, /index/);
  assert.match((await rejected(server.call("citations_task", { citations_dir: dir, stage: "assess", link_id: "l1" }))).error, /Unknown citation link|not prepared|index/i);

  // Index: read the citing block, link the exact claim, finish.
  const index = await server.call("citations_task", { citations_dir: dir, stage: "index" });
  assert.equal(index.skill.name, "reference-review");
  const step = (task: string, tool: string, params: object) => server.call("citations_step", { citations_dir: dir, task_id: task, tool, params });
  await step(index.task_id, "read_reference", { sourceId: "manuscript", ids: [claimBlock] });
  await step(index.task_id, "propose_reference_link", { id: "l1", claim: { blockId: claimBlock, quote: CLAIM }, referenceIds: ["ref-0001"],
    priority: "normal", reason: "Check the cited scope." });
  const indexed = await step(index.task_id, "finish_reference_task", { summary: "One citation", limits: "Synthetic" });
  assert.equal(indexed.done, true);
  assert.equal(indexed.job.indexFinished, true);
  assert.deepEqual(indexed.job.links.map((l: any) => l.id), ["l1"]);

  // Prepare: the server makes each reserved request and keeps its raw reply.
  let prepare = await server.call("citations_task", { citations_dir: dir, stage: "prepare", link_id: "l1" });
  let reply = await step(prepare.task_id, "resolve_reference", ROAD);
  assert.equal(reply.outcome, "candidates");
  assert.equal(requests.at(-1), "https://api.crossref.org/works/10.1234%2Ftest-one");
  assert.equal(fs.readdirSync(path.join(dir, "responses")).length, 1);
  const candidateId = reply.candidates[0].id;
  reply = await step(prepare.task_id, "get_reference_sources", { candidateId });
  for (let n = 0; reply.acquisition?.nextActions?.length && n < 20; n++) {
    const action = reply.acquisition.nextActions[0];
    reply = await step(prepare.task_id, action.tool, action.arguments);
  }
  const finished = await step(prepare.task_id, "finish_reference_preparation", { summary: "Abstract obtained", limits: "Full text unavailable" });
  assert.equal(finished.done, true);
  const checkpoint = finished.job.checkpoint;
  assert.ok(checkpoint, "the full text was unavailable, so the job waits for the user");
  assert.ok(checkpoint.actions.includes("use_available"));
  assert.match((await rejected(server.call("citations_task", { citations_dir: dir, stage: "prepare", link_id: "l1" }))).error, /not active|awaiting|waiting/i);

  // The user narrows to the abstract; the job resumes and preparation finishes.
  const answered = await server.call("citations_checkpoint", { citations_dir: dir, action: "use_available", reason: "Compare the abstract only in this synthetic test." });
  assert.equal(answered.resumed, true);
  assert.equal(answered.job.status, "running");
  prepare = await server.call("citations_task", { citations_dir: dir, stage: "prepare", link_id: "l1" });
  const ready = await step(prepare.task_id, "finish_reference_preparation", { summary: "Abstract scope", limits: "Full text not checked" });
  assert.equal(ready.prepared, true);

  // Assess opens with the comparison tools; here the link is left unchecked instead.
  const assess = await server.call("citations_task", { citations_dir: dir, stage: "assess", link_id: "l1" });
  assert.ok(assess.contract.tools.some((tool: any) => tool.name === "save_reference_assessment"));
  assert.match((await rejected(step(assess.task_id, "adopt", {}))).error, /Unknown tool adopt/);
  await server.call("citations_leave_unchecked", { citations_dir: dir, link_id: "l1", stage: "assess", reason: "Synthetic test stops here." });
  const done = await server.call("citations_finish", { citations_dir: dir, status: "complete" });
  assert.equal(done.status, "complete");
  const md = fs.readFileSync(done.report, "utf8");
  assert.match(md, /^# Citation check: note\.md\n/);
  assert.match(md, /\nJob job-1: complete · 1 link · 0 compared · 1 unchecked · 0 deferred · 3 lookups\n/);
  assert.match(md, new RegExp(`\\n  - Claim: “${CLAIM.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}”\\n`));
  assert.equal(done.summary, ["**Citation check** (complete · 1 link · 0 compared · 1 unchecked · 0 deferred · 3 lookups)", "",
    `- l1 [R1] “${CLAIM}” → unchecked: Synthetic test stops here.`, "",
    `Full report (claims, reasons, component evidence, source passages): ${done.report}`].join("\n"));
  assert.match(done.show, /exactly as written/);
  // A new job can start after the first is closed.
  assert.equal((await server.call("citations_start", { work_dir })).job_id, "job-2");
});

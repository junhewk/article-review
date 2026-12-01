import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ToolError } from "./common.ts";
import { Server } from "./server.ts";

const MANUSCRIPT = [
  "# A synthetic policy paper",
  "## Background",
  "The programme applies to small rural clinics only. It was piloted in three districts.",
  "## Argument",
  "Therefore every clinic in the country must adopt the programme immediately.",
].join("\n\n");

function setup(t: { after: (fn: () => void) => void }) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articlereviewer-review-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "paper.md");
  fs.writeFileSync(file, MANUSCRIPT);
  return { file, server: new Server({ cwd: root }) };
}
const rejected = async (promise: Promise<unknown>) => {
  try { await promise; } catch (error) { assert.ok(error instanceof ToolError, String(error)); return error.payload; }
  assert.fail("expected a rejection");
};

test("section review: units in any order, reopening, labelled candidates and a readable report", async t => {
  const { file, server } = setup(t);
  const { work_dir } = await server.call("open_source", { path: file });
  const start = await server.call("section_start", { work_dir, language: "en" });
  assert.match(start.review_dir, /paper\.md\.articlereviewer\/section$/);
  assert.equal(start.units.length, 2);
  const [, argument] = start.units;
  // The later unit first.
  const opened = await server.call("review_open_unit", { review_dir: start.review_dir, unit_id: argument.id });
  assert.ok(opened.contract.tools.some((tool: any) => tool.name === "save_candidate"));
  assert.match(opened.contract.system, /prose segment, writing in English/);
  assert.equal(opened.skill.name, "passage-review");
  const step = (tool: string, params: object, attempt = opened.attempt_id) => server.call("review_step", { review_dir: start.review_dir, attempt_id: attempt, tool, params });
  assert.match((await rejected(step("save_candidate", {}))).error, /Read the assigned segment|required field missing/);
  const read = await step("read_segment", {});
  const target = read.selections[0].selectionId;
  // Context from elsewhere in the source can be read; it cannot become a new target.
  const context = await step("read_passages", { blockId: read.selections[0].blockId, after: 0 });
  assert.ok(context.selections.length);
  const schema = opened.contract.tools.find((tool: any) => tool.name === "save_candidate").parameters;
  assert.match((await rejected(step("save_candidate", { targetSelectionId: target }))).error, /\$\.\w+: required field missing/);
  const candidate: Record<string, unknown> = { kind: "scope_shift", targetSelectionId: target, title: "Scope widens to every clinic",
    question: "Does the conclusion about every clinic follow from a pilot limited to small rural clinics?",
    reason: "The background limits the programme to small rural clinics; the conclusion speaks of every clinic.",
    impact: "The policy's reach depends on it.", authorAnswer: "The author may intend a later national rollout.",
    evidenceSelectionIds: [target], support: "unlicensed_inference", authorAnswerStatus: "uncertain", concernDomain: "study_or_argument" };
  for (const key of Object.keys(candidate)) if (!(key in schema.properties)) delete candidate[key];
  const saved = await step("save_candidate", candidate);
  assert.equal(saved.candidateId, "P1", "an uncertain author answer is a label, not a reason to hide the finding");
  const finished = await step("finish_segment", {});
  assert.equal(finished.done, true);
  const report = fs.readFileSync(finished.report, "utf8");
  assert.match(report, /- \*\*P1\. \[unit 2 · Argument\] Scope widens to every clinic \[scope shift · unlicensed inference\]\*\*\n  - Question: Does the conclusion/);
  assert.match(report, /  - Labels: author answer uncertain/);
  assert.match(report, /  - Target: “Therefore every clinic in the country must adopt the programme immediately\.”/);
  // Opening the same unit again is a new attempt.
  const again = await server.call("review_open_unit", { review_dir: start.review_dir, unit_id: argument.id });
  assert.notEqual(again.attempt_id, opened.attempt_id);
  assert.match((await rejected(step("read_segment", {}, "attempt-nope"))).error, /Unknown attempt_id/);
  assert.match((await rejected(step("adopt", {}))).error, /Unknown tool adopt/);
  const listed = await server.call("review_units", { review_dir: start.review_dir });
  assert.deepEqual(listed.units.map((u: any) => [u.attempts, u.completed]), [[0, 0], [2, 1]]);
  // Closing before every unit is done is labelled stopped; a new start covers every unit again.
  const closed = await server.call("review_finish", { review_dir: start.review_dir });
  assert.deepEqual([closed.status, closed.candidates], ["stopped", 1]);
  assert.equal(closed.summary, ["**Section review** (1 of 2 units complete · 1 candidate)", "",
    "- P1. [unit 2 · Argument] Scope widens to every clinic [scope shift · unlicensed inference]", "",
    `Full report (questions, reasons, impact, author answers, source passages): ${closed.report}`].join("\n"));
  assert.match(closed.show, /exactly as written/);
  assert.equal(listed.summary.split("\n")[0], "**Section review** (1 of 2 units complete · 1 candidate)");
  const next = await server.call("section_start", { work_dir });
  assert.equal(next.traversal, "scan-2");
  assert.equal(next.language, "en");
});

test("methodology review keeps its profile's reconstruction-first tools in its own folder", async t => {
  const { file, server } = setup(t);
  const { work_dir } = await server.call("open_source", { path: file });
  const start = await server.call("methodology_start", { work_dir, profile: "quantitative", language: "en" });
  assert.match(start.review_dir, /methodology\/quantitative$/);
  const opened = await server.call("review_open_unit", { review_dir: start.review_dir, unit_id: start.units[0].id });
  assert.ok(opened.contract.tools.some((tool: any) => tool.name === "save_method_reconstruction"));
  assert.equal(opened.skill.name, "methodology-review");
  await server.call("review_step", { review_dir: start.review_dir, attempt_id: opened.attempt_id, tool: "read_segment", params: {} });
  const early = await rejected(server.call("review_step", { review_dir: start.review_dir, attempt_id: opened.attempt_id, tool: "finish_segment", params: {} }));
  assert.match(early.error, /method reconstruction/);
  assert.match((await rejected(server.call("methodology_start", { work_dir, profile: "astrology" }))).error, /\$\.profile/);
  // The section review is separate.
  const section = await server.call("section_start", { work_dir });
  assert.notEqual(section.review_dir, start.review_dir);
});

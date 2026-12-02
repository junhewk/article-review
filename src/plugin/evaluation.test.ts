/**
 * The synthetic evaluation manuscript (test/fixtures/eval/trial.md, docs/evaluation.md): what the
 * server itself finds in it, so an agent run is judged against a known answer. The agent's own
 * judgments (which table values to check, checklist items) are left to the evaluation.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Server } from "./server.ts";
import { packageRoot } from "./package.ts";

async function opened(t: { after: (fn: () => void) => void }) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "article-review-eval-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "trial.md");
  fs.copyFileSync(path.join(packageRoot(), "test", "fixtures", "eval", "trial.md"), file);
  const server = new Server({ cwd: root });
  return { server, work_dir: (await server.call("open_source", { path: file })).work_dir as string, root };
}

test("evaluation manuscript: the structure needs no check, and the scan finds the planted t test and percentage", async t => {
  const { server, work_dir } = await opened(t);
  const again = await server.call("open_source", { path: path.join(path.dirname(work_dir), "trial.md") });
  assert.equal(again.check, undefined);
  const checked = await server.call("numbers_check", { work_dir });
  assert.doesNotMatch(checked.summary, /Structure to check/);
  const state = JSON.parse(fs.readFileSync(path.join(work_dir, "numbers", "state.json"), "utf8"));
  assert.deepEqual(state.scan.findings.map((f: any) => [f.quote, f.status]), [
    ["OR 0.51, 95% CI 0.27–0.96, p = .04", "consistent"],
    ["t(118) = 2.10, p = .38", "decision_error"],
    ["χ2(1) = 2.31, p = .13", "consistent"],
    ["11/60 (18%)", "consistent"],
    ["18/60 (30%)", "consistent"],
    ["12/40 (35%)", "inconsistent"],
    ["OR 0.51, 95% CI 0.27–0.96, p = .04", "consistent"],
  ]);
});

test("evaluation manuscript: the planted table, 2×2 and sample-size errors, and their correct neighbours", async t => {
  const { server, work_dir } = await opened(t);
  const calc = async (kind: string, values: object, block: string) =>
    (await server.call("numbers_calculate", { work_dir, kind, values, blocks: [block] })).calculation.status;
  const table = "seg-00026", results = "seg-00027", size = "seg-00018";
  assert.equal(await calc("grim", { mean: "1.51", n: "60" }, table), "inconsistent", "usual care, missed visits");
  assert.equal(await calc("grim", { mean: "1.47", n: "60" }, table), "consistent", "reminder group, missed visits");
  assert.equal(await calc("percent", { count: "29", total: "60", percent: "49.2" }, table), "inconsistent", "usual care, women");
  assert.equal(await calc("percent", { count: "32", total: "60", percent: "53.3" }, table), "consistent", "reminder group, women");
  assert.equal(await calc("two_by_two", { events1: "11", total1: "60", events2: "18", total2: "60", statistic: "2.31", p: ".13" }, results),
    "inconsistent", "the printed unadjusted χ² is not the counts'");
  assert.equal(await calc("two_by_two", { events1: "11", total1: "60", events2: "18", total2: "60", estimate: "0.51" }, results),
    "inconsistent", "the printed OR is not the crude table's (adjusted, unreported)");
  assert.equal(await calc("power_two_proportions", { percent1: "30", percent2: "12", n: "60", power: "80", alpha: "0.05" }, size),
    "inconsistent", "60 per group gives 68% power, not 80%");
});

test("evaluation manuscript: two numbered references the text cites by author and year; a 44-item CONSORT list", async t => {
  const { server, work_dir } = await opened(t);
  const references = await server.call("references_check", { work_dir });
  assert.deepEqual([references.referenceCount, references.citationStyle, references.issues.map((i: any) => i.kind)],
    [2, "numbered", ["uncited_reference", "uncited_reference"]]);
  const checklist = await server.call("checklist_start", { work_dir, guideline: "consort-2025" });
  assert.equal(checklist.items.length, 44);
});

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ToolError, schemaProblem } from "./common.ts";
import { Server } from "./server.ts";
import { handle } from "./mcp.ts";
import { argumentLines, draftMarkdown, screenSummary } from "./argument-summary.ts";
import { docFixture, docFootnotes, docParagraphs, hwpFixture, hwpxFixture } from "../../test/support/document-fixtures.ts";

const SOURCE = [
  "# A public synthetic policy",
  "Public synthetic safety example. ".repeat(40).trim(),
  "A proposed policy, its conditions, and an illustration.",
  "A conditional conclusion and a reply to an objection.",
].join("\n\n");

function setup(t: { after: (fn: () => void) => void }, text = SOURCE, name = "paper.md") {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articlereviewer-plugin-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, name);
  fs.writeFileSync(file, text);
  return { root, file, server: new Server({ cwd: root, clock: () => "2026-12-01T00:00:00.000Z" }) };
}
const rejected = async (promise: Promise<unknown>) => {
  try { await promise; } catch (error) { assert.ok(error instanceof ToolError, String(error)); return error.payload; }
  assert.fail("expected a rejection");
};
async function started(server: Server, file: string, language = "en") {
  const { work_dir } = await server.call("open_source", { path: file });
  return server.call("draft_start", { work_dir, language });
}
async function readEverything(server: Server, dir: string) {
  const outline = await server.call("draft_outline", { draft_dir: dir, after: null });
  assert.equal(outline.readCredit, false);
  for (const group of outline.groups) {
    let after = null;
    do { const page = await server.call("draft_read_group", { draft_dir: dir, groupId: group.id, after }); after = page.nextCursor; } while (after);
  }
  return selections(dir);
}
const selections = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, "session.json"), "utf8"))
  .backbone.reading.selections.map((s: any) => s.selectionId) as string[];
function draft(ids: string[], statement = "Synthetic substantive claim") {
  const [first, second = first, third = second] = ids;
  const step = (id: string, role: string, selection: string, conditions: string[] = []) => ({ id, role, claimType: "normative",
    statement: `${statement} ${id}`, attribution: "source_grounded", conditions, qualifications: [], selectionIds: [selection] });
  return { problem: { statement: "Which safety measure should the facility take?", selectionIds: [first] },
    steps: [step("P", "premise", first), step("N", "premise", second, ["The outcome can be prevented"]),
      step("C", "main_conclusion", third)],
    connections: [{ id: "joint", from: ["N", "P"], to: "C", kind: "support", explanation: "Joint substantive reasons",
      inference: { kind: "rule_application", ruleId: "N", bindings: [{ conditionIndex: 0, groundIds: ["P"] }] },
      attribution: "author_stated", selectionIds: [third] }],
    supportingMaterial: [{ id: "reply", kind: "reply", title: "Reply on the limitation", summary: "The author's reply retains a limitation", targetStepIds: ["C"], selectionIds: [third] }],
    mainConclusionId: "C", scope: "Main synthetic reasoning only", limits: "Not semantic verification" };
}

test("open_source makes one work folder beside the source, reuses it, and keeps an old one when the file changes", async t => {
  const { root, file, server } = setup(t);
  const first = await server.call("open_source", { path: file });
  assert.equal(first.work_dir, path.join(root, "paper.md.articlereviewer"));
  assert.equal(first.source.format, "markdown");
  assert.equal(fs.statSync(first.work_dir).mode & 0o077, 0);
  const again = await server.call("open_source", { path: "paper.md" });
  assert.equal(again.work_dir, first.work_dir);
  assert.equal(again.archived_previous, undefined);
  fs.appendFileSync(file, "\n\nA later synthetic paragraph.");
  const changed = await server.call("open_source", { path: file });
  assert.equal(changed.work_dir, first.work_dir);
  assert.match(changed.archived_previous, /paper\.md\.articlereviewer-[0-9a-f]{8}$/);
  assert.ok(fs.existsSync(path.join(changed.archived_previous, "source.json")));
  assert.notEqual(changed.source.sha256, first.source.sha256);
  fs.writeFileSync(path.join(root, "paper.xyz"), "x");
  assert.match((await rejected(server.call("open_source", { path: path.join(root, "paper.xyz") }))).error, /Unsupported source format/);
  assert.match((await rejected(server.call("draft_start", { work_dir: root }))).error, /call open_source first/);
});

test("DOC, HWP and HWPX sources open through their readers", async t => {
  const { root, server } = setup(t);
  for (const [name, bytes, format] of [["paper.doc", docFixture(docParagraphs, docFootnotes), "doc"], ["paper.hwp", hwpFixture(), "hwp"],
    ["paper.hwpx", hwpxFixture(), "hwpx"]] as const) {
    fs.writeFileSync(path.join(root, name), bytes);
    const opened = await server.call("open_source", { path: path.join(root, name) });
    assert.equal(opened.source.format, format, name);
    assert.ok(opened.source.blocks > 0, name);
    const started = await server.call("draft_start", { work_dir: opened.work_dir });
    const outline = await server.call("draft_outline", { draft_dir: started.draft_dir, after: null });
    assert.ok(outline.groups.length > 0, name);
  }
});

test("a draft reads the source through the core, saves readable views and can be resubmitted", async t => {
  const { server, file } = setup(t);
  const start = await started(server, file);
  assert.match(start.draft_dir, /argument\/draft-1$/);
  assert.match(start.instructions, /provisional starting point/);
  const ids = await readEverything(server, start.draft_dir);
  assert.equal((await server.call("draft_reading_status", { draft_dir: start.draft_dir })).complete, true);
  const saved = await server.call("draft_submit", { draft_dir: start.draft_dir, ...draft(ids) });
  assert.equal(saved.status, "complete");
  const backbone = JSON.parse(fs.readFileSync(saved.outputs.json, "utf8"));
  assert.equal(backbone.version, "argument-draft-3");
  assert.equal(backbone.coverage.complete, true);
  assert.equal(backbone.steps[0].evidence[0].quote.length > 0, true, "the core resolves exact passages");
  assert.deepEqual(Object.keys(saved.outputs).sort(), ["json", "markdown"]);
  assert.match(saved.summary, /^\*\*Argument reconstruction draft\*\* \(unreviewed\)\n\nProblem: Which safety measure/);
  assert.match(saved.summary, /\n\d+\. ∴ Synthetic substantive claim C \[conclusion\] ← 1, 2\n/);
  assert.equal(saved.summary.includes("Reply on the limitation"), false, "objections and replies stay in the file");
  assert.ok(saved.summary.endsWith(saved.outputs.markdown));
  const markdown = fs.readFileSync(saved.outputs.markdown, "utf8");
  assert.match(markdown, /^# Argument reconstruction draft \(unreviewed\): paper\.md/);
  assert.match(markdown, /- Condition: The outcome can be prevented ← 1/);
  assert.match(markdown, /\n   > Public synthetic safety example/);
  assert.match(markdown, /Synthetic substantive claim C[^]*\n   - Reply: Reply on the limitation\n     - The author's reply retains a limitation\n/);
  for (const output of Object.values<string>(saved.outputs)) assert.equal(fs.statSync(output).mode & 0o077, 0);
  const again = await server.call("draft_submit", { draft_dir: start.draft_dir, ...draft(ids, "Revised claim") });
  assert.equal(again.submission, 2);
  assert.match(fs.readFileSync(saved.outputs.markdown, "utf8"), /Revised claim/);
  assert.match(again.summary, /Revised claim/);
  // A second draft of the same source gets its own folder.
  const second = await server.call("draft_start", { work_dir: path.dirname(path.dirname(start.draft_dir)) });
  assert.match(second.draft_dir, /argument\/draft-2$/);
});

test("rejected calls are reported and the draft goes on", async t => {
  const { server, file } = setup(t);
  const start = await started(server, file, "ko");
  assert.match((await rejected(server.call("draft_submit", { draft_dir: start.draft_dir, ...draft(["s1"]) }))).error, /actually delivered/);
  assert.match((await rejected(server.call("draft_outline", { draft_dir: start.draft_dir, after: null, extra: 1 }))).error, /\$\.extra: unexpected field/);
  assert.match((await rejected(server.call("draft_outline", { draft_dir: start.draft_dir, after: "" }))).error, /\$\.after: text is empty/);
  assert.ok((await rejected(server.call("draft_read_group", { draft_dir: start.draft_dir, groupId: "no-such-group", after: null }))).error);
  const ids = await readEverything(server, start.draft_dir);
  const saved = await server.call("draft_submit", { draft_dir: start.draft_dir, ...draft(ids) });
  assert.equal(saved.status, "complete");
  const session = JSON.parse(fs.readFileSync(path.join(start.draft_dir, "session.json"), "utf8"));
  assert.deepEqual([session.status, session.submissions], ["complete", 1]);
});

test("a draft from partial reading is saved and says so", async t => {
  const { server, file } = setup(t, [SOURCE, "## A later section", "Synthetic later reasoning. ".repeat(400)].join("\n\n"));
  const start = await started(server, file);
  const outline = await server.call("draft_outline", { draft_dir: start.draft_dir, after: null });
  assert.ok(outline.groups.length > 1);
  await server.call("draft_read_group", { draft_dir: start.draft_dir, groupId: outline.groups[0].id, after: null });
  const saved = await server.call("draft_submit", { draft_dir: start.draft_dir, ...draft(selections(start.draft_dir)) });
  assert.equal(saved.coverage.complete, false);
  assert.match(saved.summary, /\d+ of \d+ source groups not read/);
});

test("an unknown selector saves nothing; a changed source is reported", async t => {
  const { server, file, root } = setup(t);
  const start = await started(server, file);
  const ids = await readEverything(server, start.draft_dir);
  assert.ok((await rejected(server.call("draft_submit", { draft_dir: start.draft_dir, ...draft(["s999", ...ids.slice(1)]) }))).error);
  assert.equal(fs.existsSync(path.join(start.draft_dir, "backbone.json")), false);
  fs.appendFileSync(file, "\n\nA later edit.");
  const changed = await rejected(new Server({ cwd: root }).call("draft_reading_status", { draft_dir: start.draft_dir }));
  assert.match(changed.error, /source file changed/);
  assert.match((await rejected(server.call("draft_reading_status", { draft_dir: start.draft_dir }))).error, /source file changed/);
});

test("finish_incomplete records limits", async t => {
  const { server, file } = setup(t);
  const start = await started(server, file);
  const saved = await server.call("draft_finish_incomplete", { draft_dir: start.draft_dir, scope: "Only the title was delivered", limits: "Source delivery stopped" });
  assert.equal(saved.status, "incomplete");
  assert.match(saved.summary, /^Reconstruction incomplete: Source delivery stopped/);
  assert.match(fs.readFileSync(saved.outputs.markdown, "utf8"), /^# Reconstruction incomplete/);
});

test("the summary lists one line per item, premises before what they support, named material beside its target", () => {
  const step = (id: string, role: string, statement: string, more: object = {}) => ({ id, role, claimType: "factual", statement, attribution: "source_grounded",
    conditions: [], qualifications: [], evidence: [], ...more });
  const link = (id: string, from: string[], to: string, more: object = {}) => ({ id, from, to, kind: "support", explanation: `why ${id}`,
    inference: { kind: "reasoning", ruleId: null, bindings: [] }, attribution: "author_stated", evidence: [], ...more });
  const result = { status: "complete", problem: { statement: "무엇을 해야 하는가?", evidence: [] }, scope: "s", limits: "l", mainConclusionId: "c",
    // The draft lists the conclusion first; the summary still puts premises before it.
    steps: [step("c", "main_conclusion", "결론이다"), step("m", "intermediate_conclusion", "소결이다"), step("a", "premise", "첫 전제다", { claimType: "evaluative" }),
      step("b", "premise", "보충 전제다", { attribution: "model_inferred" }), step("x", "intermediate_conclusion", "함축이다")],
    connections: [link("l1", ["a"], "m"), link("l2", ["m", "b"], "c", { attribution: "model_reconstructed" }),
      link("l3", ["c"], "x", { inference: { kind: "implication", ruleId: null, bindings: [] } })],
    supportingMaterial: [{ id: "t", kind: "thought_experiment", title: "구명보트 사고 실험", summary: "긴 설명", targetStepIds: ["a"], evidence: [] },
      { id: "r", kind: "reply", title: "비용 반론에 대한 응답", summary: "긴 응답", targetStepIds: ["c"], evidence: [] },
      { id: "d", kind: "definition", title: "정의", summary: "파일에만", targetStepIds: ["a"], evidence: [] }] };
  const summary = screenSummary(result, "ko", "/tmp/draft.md");
  assert.equal(summary, [
    "**논증 재구성 초안** (검토 전)", "", "문제: 무엇을 해야 하는가?", "",
    "1. 첫 전제다 [가치 평가]", "2. (사고 실험) 구명보트 사고 실험", "3. ∴ 소결이다 [소결] ← 1",
    "4. 보충 전제다 [사실 · 보충]", "5. ∴ 결론이다 [결론] ← 3, 4 (모델 재구성)",
    "6. ∴ 함축이다 [함축] ← 5", "", "전체(도출 설명, 조건, 반론과 응답, 원문 구절, 한계): /tmp/draft.md"].join("\n"));
  assert.equal(argumentLines(result).length, 6);
  const markdown = draftMarkdown(result, { language: "ko", sourceName: "x.pdf", sourceSha256: "0".repeat(64), generated: "now" });
  assert.match(markdown, /## 그 밖의 첨부 자료\n\n- \(정의\) 정의 → 1: 파일에만/);
  assert.match(markdown, /   - 도출 3, 4 \(모델 재구성\): why l2\n   - 응답: 비용 반론에 대한 응답\n     - 긴 응답\n/);
  // A cycle does not loop forever; the draft's own order is kept.
  const cyclic = { ...result, connections: [...result.connections, link("l4", ["c"], "a")] };
  assert.equal(argumentLines(cyclic).length, 6);
});

test("the schema check names the failing path", () => {
  const schema = { type: "object", additionalProperties: false, required: ["a"], properties: { a: { type: "array", maxItems: 1, items: { type: "string", minLength: 1, maxLength: 3 } } } };
  assert.equal(schemaProblem({ a: ["abc"] }, schema), null);
  assert.equal(schemaProblem({ a: ["abcd"] }, schema), "$.a[0]: at most 3 characters (got 4)");
  assert.equal(schemaProblem({ a: [" "] }, schema), "$.a[0]: text is empty");
  assert.equal(schemaProblem({}, schema), "$.a: required field missing");
});

test("the MCP surface lists every tool once and returns rejections as tool errors", async t => {
  const { file, server } = setup(t);
  const init: any = await handle(server, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } });
  assert.equal(init.result.protocolVersion, "2025-03-26");
  assert.equal(init.result.serverInfo.name, "articlereviewer");
  assert.equal(await handle(server, { jsonrpc: "2.0", method: "notifications/initialized" }), null);
  const list: any = await handle(server, { jsonrpc: "2.0", id: 2, method: "tools/list" });
  const names = list.result.tools.map((tool: any) => tool.name);
  assert.deepEqual(names.slice(0, 7), ["open_source", "draft_start", "draft_outline", "draft_read_group", "draft_reading_status", "draft_submit", "draft_finish_incomplete"]);
  assert.equal(new Set(names).size, names.length);
  for (const tool of list.result.tools.filter((tool: any) => tool.name.startsWith("draft_") && tool.name !== "draft_start"))
    assert.equal(tool.inputSchema.required[0], "draft_dir");
  const call: any = await handle(server, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "draft_reading_status", arguments: { draft_dir: path.dirname(file) } } });
  assert.equal(call.result.isError, true);
  assert.match(JSON.parse(call.result.content[0].text).error, /call draft_start first/);
});

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ToolError, schemaProblem } from "./common.ts";
import { Server } from "./server.ts";
import { handle } from "./mcp.ts";
import { diagramRanks, draftHtml, draftMermaid, wrapText } from "./argument-render.ts";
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
    supportingMaterial: [{ id: "reply", kind: "reply", summary: "The author's reply retains a limitation", targetStepIds: ["C"], selectionIds: [third] }],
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
  assert.equal(saved.reviewStatus, "unreviewed_draft");
  const backbone = JSON.parse(fs.readFileSync(saved.outputs.json, "utf8"));
  assert.equal(backbone.version, "argument-draft-2");
  assert.equal(backbone.coverage.complete, true);
  assert.equal(backbone.steps[0].evidence[0].quote.length > 0, true, "the core resolves exact passages");
  assert.match(fs.readFileSync(saved.outputs.text, "utf8"), /^Argument reconstruction draft/);
  const html = fs.readFileSync(saved.outputs.html, "utf8");
  assert.match(html, /<svg class="diagram"/);
  assert.equal(/<script|https?:\/\//.test(html), false, "the page is static and loads nothing");
  assert.match(fs.readFileSync(saved.outputs.mermaid, "utf8"), /^flowchart TD\n/);
  for (const output of Object.values<string>(saved.outputs)) assert.equal(fs.statSync(output).mode & 0o077, 0);
  const again = await server.call("draft_submit", { draft_dir: start.draft_dir, ...draft(ids, "Revised claim") });
  assert.equal(again.submission, 2);
  assert.match(fs.readFileSync(saved.outputs.html, "utf8"), /Revised claim/);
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
  assert.match(fs.readFileSync(saved.outputs.html, "utf8"), /Drafted from partial reading/);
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
  assert.match(fs.readFileSync(saved.outputs.html, "utf8"), /Reconstruction incomplete/);
});

test("views escape model text and keep joint premises and cycles visible", () => {
  const result = { status: "complete", problem: { statement: "<problem>", evidence: [] }, scope: "s", limits: "l",
    steps: [{ id: "a", role: "premise", claimType: "factual", statement: "<script>alert(1)</script> \"quoted\"", attribution: "model_inferred", conditions: [], qualifications: [], evidence: [] },
      { id: "b", role: "premise", claimType: "factual", statement: "두 번째 전제", attribution: "source_grounded", conditions: [], qualifications: [], evidence: [] },
      { id: "c", role: "main_conclusion", claimType: "normative", statement: "결론", attribution: "source_grounded", conditions: [], qualifications: [], evidence: [] }],
    connections: [{ id: "e", from: ["a", "b"], to: "c", kind: "support", explanation: "joint", inference: { kind: "reasoning", ruleId: null, bindings: [] }, attribution: "model_reconstructed", evidence: [] }],
    supportingMaterial: [] };
  const html = draftHtml(result, { language: "ko", sourceName: "x.pdf", sourceSha256: "0".repeat(64), generated: "now" });
  assert.equal(html.includes("<script>"), false);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /class="join"/);
  const mermaid = draftMermaid(result, "ko");
  assert.match(mermaid, /S1 --- J1\n  S2 --- J1\n  J1 -->/);
  assert.match(mermaid, /#quot;quoted#quot;/);
  assert.equal(mermaid.includes("<script>"), false);
  const ranks = diagramRanks(result.steps, [...result.connections, { from: ["c"], to: "a" }]);
  assert.equal(ranks.get("a"), ranks.get("c"), "a cycle shares a row instead of looping forever");
  assert.deepEqual(wrapText("가나다라마바", 6, 5), ["가나다", "라마바"]);
  assert.deepEqual(wrapText("one two three four", 7, 2), ["one two", "three…"]);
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

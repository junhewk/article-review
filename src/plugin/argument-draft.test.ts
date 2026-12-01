import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ArgumentDraftHost, DraftToolError, schemaProblem } from "./argument-draft-host.ts";
import { diagramRanks, draftHtml, draftMermaid, wrapText } from "./argument-draft-render.ts";
import { handle } from "./argument-draft-mcp.ts";

const SOURCE = [
  "# A public synthetic policy",
  "Public synthetic safety example. ".repeat(40).trim(),
  "A proposed policy, its conditions, and an illustration.",
  "A conditional conclusion and a reply to an objection.",
].join("\n\n");

function setup(t: { after: (fn: () => void) => void }, text = SOURCE) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "argument-draft-plugin-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "paper.md");
  fs.writeFileSync(file, text);
  return { root, file, host: new ArgumentDraftHost({ cwd: root, clock: () => "2026-12-01T00:00:00.000Z" }) };
}
const rejected = async (promise: Promise<unknown>) => {
  try { await promise; } catch (error) { assert.ok(error instanceof DraftToolError); return error.payload; }
  assert.fail("expected a rejection");
};
async function readEverything(host: ArgumentDraftHost, dir: string) {
  const outline = await host.call("document_outline", { draft_dir: dir, after: null });
  assert.equal(outline.readCredit, false);
  for (const group of outline.groups) {
    let after = null;
    do { const page = await host.call("read_group", { draft_dir: dir, groupId: group.id, after }); after = page.nextCursor; } while (after);
  }
  const session = JSON.parse(fs.readFileSync(path.join(dir, "session.json"), "utf8"));
  return session.backbone.reading.selections.map((s: any) => s.selectionId) as string[];
}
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

test("a draft reads the source through the core, saves readable views and can be resubmitted", async t => {
  const { root, file, host } = setup(t);
  const start = await host.call("start_draft", { path: file, language: "en", out_dir: "out" });
  assert.equal(start.draft_dir, path.join(root, "out"));
  assert.match(start.instructions, /provisional starting point/);
  const ids = await readEverything(host, start.draft_dir);
  const status = await host.call("reading_status", { draft_dir: start.draft_dir });
  assert.equal(status.complete, true);
  const saved = await host.call("submit_backbone", { draft_dir: start.draft_dir, ...draft(ids) });
  assert.equal(saved.status, "complete");
  assert.equal(saved.reviewStatus, "unreviewed_draft");
  const backbone = JSON.parse(fs.readFileSync(saved.outputs.json, "utf8"));
  assert.equal(backbone.version, "argument-draft-2");
  assert.equal(backbone.completionMeaning, "submission_only");
  assert.equal(backbone.coverage.complete, true);
  assert.equal(backbone.steps[0].evidence[0].quote.length > 0, true, "the core resolves exact passages");
  assert.match(fs.readFileSync(saved.outputs.text, "utf8"), /^Argument reconstruction draft/);
  const html = fs.readFileSync(saved.outputs.html, "utf8");
  assert.match(html, /<svg class="diagram"/);
  assert.match(html, /Model draft · unreviewed/);
  assert.equal(/<script|https?:\/\//.test(html), false, "the page is static and loads nothing");
  assert.match(fs.readFileSync(saved.outputs.mermaid, "utf8"), /^flowchart TD\n/);
  for (const output of Object.values<string>(saved.outputs)) assert.equal(fs.statSync(output).mode & 0o077, 0);
  const again = await host.call("submit_backbone", { draft_dir: start.draft_dir, ...draft(ids, "Revised claim") });
  assert.equal(again.submission, 2);
  assert.match(fs.readFileSync(saved.outputs.html, "utf8"), /Revised claim/);
});

test("rejected calls are reported and the draft goes on", async t => {
  const { file, host } = setup(t);
  const start = await host.call("start_draft", { path: file, out_dir: "out" });
  const unknown = await rejected(host.call("submit_backbone", { draft_dir: start.draft_dir, ...draft(["s1"]) }));
  assert.match(unknown.error, /actually delivered/);
  const schema = await rejected(host.call("document_outline", { draft_dir: start.draft_dir, after: null, extra: 1 }));
  assert.match(schema.error, /\$\.extra: unexpected field/);
  const cursor = await rejected(host.call("document_outline", { draft_dir: start.draft_dir, after: "" }));
  assert.match(cursor.error, /\$\.after: text is empty/);
  const group = await rejected(host.call("read_group", { draft_dir: start.draft_dir, groupId: "no-such-group", after: null }));
  assert.ok(group.error);
  // None of these ended anything: the draft reads on and saves.
  const ids = await readEverything(host, start.draft_dir);
  const saved = await host.call("submit_backbone", { draft_dir: start.draft_dir, ...draft(ids) });
  assert.equal(saved.status, "complete");
  const session = JSON.parse(fs.readFileSync(path.join(start.draft_dir, "session.json"), "utf8"));
  assert.equal(session.status, "complete");
  assert.equal(session.submissions, 1);
});

test("a draft from partial reading is saved and says so", async t => {
  const { file, host } = setup(t, [SOURCE, "## A later section", "Synthetic later reasoning. ".repeat(400)].join("\n\n"));
  const start = await host.call("start_draft", { path: file, out_dir: "out", language: "en" });
  const outline = await host.call("document_outline", { draft_dir: start.draft_dir, after: null });
  assert.ok(outline.groups.length > 1);
  await host.call("read_group", { draft_dir: start.draft_dir, groupId: outline.groups[0].id, after: null });
  const session = JSON.parse(fs.readFileSync(path.join(start.draft_dir, "session.json"), "utf8"));
  const ids = session.backbone.reading.selections.map((s: any) => s.selectionId);
  const saved = await host.call("submit_backbone", { draft_dir: start.draft_dir, ...draft(ids) });
  assert.equal(saved.coverage.complete, false);
  assert.match(fs.readFileSync(saved.outputs.html, "utf8"), /Drafted from partial reading/);
});

test("an unknown selector saves nothing; a changed source is reported", async t => {
  const { file, host } = setup(t);
  const start = await host.call("start_draft", { path: file, out_dir: "out" });
  const ids = await readEverything(host, start.draft_dir);
  const bad = await rejected(host.call("submit_backbone", { draft_dir: start.draft_dir, ...draft(["s999", ...ids.slice(1)]) }));
  assert.ok(bad.error);
  assert.equal(fs.existsSync(path.join(start.draft_dir, "backbone.json")), false);

  const fresh = new ArgumentDraftHost();
  const other = await fresh.call("start_draft", { path: file, out_dir: path.join(path.dirname(file), "second") });
  fs.appendFileSync(file, "\n\nA later edit.");
  const changed = await rejected(new ArgumentDraftHost().call("reading_status", { draft_dir: other.draft_dir }));
  assert.match(changed.error, /source file changed/);
});

test("start_draft refuses a used folder and an unsupported format", async t => {
  const { root, file, host } = setup(t);
  fs.mkdirSync(path.join(root, "used")); fs.writeFileSync(path.join(root, "used", "x"), "");
  assert.match((await rejected(host.call("start_draft", { path: file, out_dir: "used" }))).error, /new or empty/);
  fs.writeFileSync(path.join(root, "paper.hwp"), "x");
  assert.match((await rejected(host.call("start_draft", { path: path.join(root, "paper.hwp") }))).error, /Unsupported source format/);
  const started = await host.call("start_draft", { path: file });
  // Beside the source (resolved through symlinks such as macOS /var), not in the server's working folder.
  assert.match(path.relative(fs.realpathSync(root), started.draft_dir), /^argument-drafts\/paper-\d{8}-\d{6}$/);
});

test("finish_incomplete records limits", async t => {
  const { file, host } = setup(t);
  const start = await host.call("start_draft", { path: file, out_dir: "out", language: "en" });
  const saved = await host.call("finish_incomplete", { draft_dir: start.draft_dir, scope: "Only the title was delivered", limits: "Source delivery stopped" });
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

test("the MCP surface lists the kernel tools and returns rejections as tool errors", async t => {
  const { file, host } = setup(t);
  const init: any = await handle(host, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } });
  assert.equal(init.result.protocolVersion, "2025-03-26");
  assert.equal(await handle(host, { jsonrpc: "2.0", method: "notifications/initialized" }), null);
  const list: any = await handle(host, { jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.deepEqual(list.result.tools.map((tool: any) => tool.name),
    ["start_draft", "document_outline", "read_group", "reading_status", "submit_backbone", "finish_incomplete"]);
  for (const tool of list.result.tools.slice(1)) assert.equal(tool.inputSchema.required[0], "draft_dir");
  const call: any = await handle(host, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "reading_status", arguments: { draft_dir: path.dirname(file) } } });
  assert.equal(call.result.isError, true);
  assert.match(JSON.parse(call.result.content[0].text).error, /call start_draft first/);
});

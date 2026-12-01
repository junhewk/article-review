/** Behavioral regressions found while auditing review quality; no model or answer key. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { blocks, webReviewStart, webReviewTool } from "./web-review.ts";
import { passageFailUnit, passageFinish, passageOpenUnit, passagePlan, passageStart, passageTool } from "./passage-review.ts";

const segment = (n: number, kind: string, text: string) => ({ segment_id: `s${n}`, locator: `p:${n}`, kind, text });

test("body headings other than Introduction end the abstract without changing source text or IDs", () => {
  for (const heading of ["Background", "Methods", "1 Introduction", "II. Argument", "연구 배경"]) {
    const document = { sha256: "synthetic-section-boundary", segments: [
      segment(1, "heading", "Abstract"), segment(2, "paragraph", "A qualified abstract claim."),
      segment(3, "heading", heading), segment(4, "paragraph", "😀 The body makes a broader claim."),
      segment(5, "heading", "Discussion"), segment(6, "paragraph", "The body explains its claim."),
    ] };
    const original = structuredClone(document);
    const rows = blocks(document);
    assert.deepEqual(rows.map(b => b.section), ["abstract", "abstract", "body", "body", "body", "body"], heading);
    assert.deepEqual(document, original);
    assert.deepEqual(rows.map(b => [b.id, b.text]), document.segments.map(b => [b.segment_id, b.text]));
    const state = webReviewStart(document);
    const search = (scope: string, query: string) => webReviewTool(document, state, "search_source", { query, scope }).result;
    assert.deepEqual(search("body", "broader claim").matches.map((b: any) => b.id), ["s4"]);
    assert.equal(search("abstract", "broader claim").total, 0);
    assert.equal(search("abstract", "qualified abstract").total, 1);
    assert.deepEqual(state.readIds, [], "searches never grant reading credit");
    const read = webReviewTool(document, state, "read_passages", { ids: ["s4"] });
    assert.equal(read.result.blocks[0].section, "body");
    assert.equal(read.result.blocks[0].text, document.segments[3].text);
  }
});

test("ordinary paragraphs do not end an abstract; a second abstract remains separate", () => {
  const document = { sha256: "synthetic-two-abstracts", segments: [
    segment(1, "heading", "Abstract"), segment(2, "paragraph", "Background"),
    segment(3, "paragraph", "Methods: the abstract's structured summary."),
    segment(4, "heading", "국문 초록"), segment(5, "paragraph", "한국어 초록."),
    segment(6, "heading", "연구 배경"), segment(7, "paragraph", "본문의 주장."),
  ] };
  assert.deepEqual(blocks(document).map(b => b.section), ["abstract", "abstract", "abstract", "abstract", "abstract", "body", "body"]);
});

test("a failed passage unit is terminal, cannot count as complete, and cannot be revisited", () => {
  const document = { sha256: "synthetic-unit-failure", segments: [segment(1, "paragraph", "A source passage.")] };
  const state = passageStart(document, null, "j1", "passage_scan");
  const unit = state.units[0].id;
  const opened = passageOpenUnit(document, state, "j1", unit);
  const failed = passageFailUnit(document, opened.state, "j1", unit, "Unread evidence refused");
  assert.equal(opened.state.attempts[0].status, "running", "failure recording is atomic");
  assert.equal(failed.attempts[0].status, "failed");
  assert.match(failed.attempts[0].error, /Unread evidence/);
  assert.deepEqual(passagePlan(document, failed).remaining, []);
  assert.throws(() => passageFailUnit(document, failed, "j1", unit, "Rewrite"), /active admitted/);
  assert.throws(() => passageFailUnit(document, opened.state, "j1", "other", "Wrong unit"), /active admitted/);
  assert.throws(() => passageOpenUnit(document, failed, "j1", unit), /already attempted/);
  assert.throws(() => passageFinish(document, failed, "j1", "complete"), /cannot count as completed/);
  assert.throws(() => passageTool(document, failed, opened.attemptId, "read_segment", {}), /not running/);
  assert.ok(!opened.contract.tools.some((tool: any) => tool.name === "passage_fail_unit"), "models cannot declare their own failure coverage");
});

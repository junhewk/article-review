import assert from "node:assert/strict";
import { test } from "node:test";
import { cpLength } from "./compat/text.ts";
import { contiguousSourcePassages, readSourceGroup, readingDirectory, resolveSourceSelections,
  SOURCE_READING_LIMITS, sourceReadingGroups, startSourceReading } from "./source-reading.ts";

function document(rows: Array<[string, string]>) {
  return { sha256: "ab".repeat(32), segments: rows.map(([kind, text], index) => ({
    segment_id: `seg-${String(index + 1).padStart(5, "0")}`, kind, text, locator: `paragraph:${index + 1}` })) };
}

test("reading groups combine short headings without recutting or excluding source blocks", () => {
  const doc = document([["heading", "Title"], ...Array.from({ length: 8 }, (_, index): [string, string][] =>
    [["heading", `Subsection ${index + 1}`], ["paragraph", "x".repeat(1000)]]).flat(), ["table_row", "a | b"]]);
  const original = structuredClone(doc), groups = sourceReadingGroups(doc);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].headingTitles.length, 9);
  assert.deepEqual(groups.flatMap(group => group.spans.map(span => span.blockId)), doc.segments.map(block => block.segment_id));
  assert.deepEqual(doc, original);
  assert.deepEqual(groups, sourceReadingGroups(doc));
});

test("abstract, body and reference regions remain distinct and preserve every source character", () => {
  const doc = document([["heading", "Abstract"], ["paragraph", "Summary"], ["heading", "Background"],
    ["paragraph", "a".repeat(27000)], ["heading", "References"], ["paragraph", "Citation"],
    ["heading", "Appendix"], ["paragraph", "Appendix detail"]]);
  const groups = sourceReadingGroups(doc);
  assert.deepEqual(groups.map(group => group.section), ["abstract", "body", "body", "references", "body"]);
  for (const group of groups) {
    assert.ok(group.characters <= SOURCE_READING_LIMITS.maxCharacters);
    assert.ok(group.spans.length <= SOURCE_READING_LIMITS.maxSpans);
  }
  for (const block of doc.segments) {
    const spans = groups.flatMap(group => group.spans).filter(span => span.blockId === block.segment_id);
    assert.equal(spans[0].start, 0);
    assert.equal(spans.at(-1)!.end, cpLength(block.text));
    for (let index = 1; index < spans.length; index++) assert.equal(spans[index].start, spans[index - 1].end);
  }
});

test("directory pages are compact, source-bound navigation without reading credit", () => {
  const doc = document(Array.from({ length: 42 }, (_, index): [string, string] => ["paragraph", String(index).padEnd(16000, "x")]));
  const first = readingDirectory(doc);
  assert.equal(first.groups.length, 40); assert.equal(first.readCredit, false); assert.equal(first.total, 42);
  assert.equal("spans" in first.groups[0], false);
  assert.equal(JSON.stringify(first).includes("x".repeat(100)), false);
  assert.equal(readingDirectory(doc, first.nextCursor).groups.length, 2);
  assert.throws(() => readingDirectory(doc, "other-source"), /cursor/);
});

test("bounded grouped reads issue stable task-local selectors for exact code-point ranges", () => {
  const doc = document([["paragraph", "🙂".repeat(14000)], ["paragraph", "last paragraph"]]);
  const group = sourceReadingGroups(doc)[0];
  const initial = startSourceReading(doc, "task-A");
  const first = readSourceGroup(doc, initial, { groupId: group.id });
  assert.equal(initial.selections.length, 0);
  assert.equal(first.result.selections[0].quote, "🙂".repeat(6000));
  assert.deepEqual([first.result.selections[0].start, first.result.selections[0].end], [0, 6000]);
  assert.equal("bindingId" in first.result.selections[0], false);
  assert.ok(first.result.nextCursor); assert.equal(first.result.complete, false);
  const repeated = readSourceGroup(doc, first.state, { groupId: group.id });
  assert.deepEqual(repeated.result, first.result); assert.equal(repeated.state.selections.length, 1);
  const second = readSourceGroup(doc, first.state, { groupId: group.id, after: first.result.nextCursor });
  assert.deepEqual([second.result.selections[0].start, second.result.selections[0].end], [6000, 12000]);
  assert.equal(second.result.selections[0].selectionId, "s2");
  const third = readSourceGroup(doc, second.state, { groupId: group.id, after: second.result.nextCursor });
  assert.equal(third.result.complete, true);
  for (const result of [first.result, second.result, third.result]) {
    assert.ok(result.selections.reduce((sum, selection) => sum + cpLength(selection.quote), 0) <= 6000);
    assert.ok(result.selections.length <= 32);
    assert.ok(Buffer.byteLength(JSON.stringify(result), "utf8") <= 48000);
  }
  assert.throws(() => readSourceGroup(doc, startSourceReading(doc, "task-B"), { groupId: group.id, after: first.result.nextCursor }), /another range or task/);
});

test("short blocks and JSON escaping respect span and serialized delivery limits", () => {
  const doc = document(Array.from({ length: 64 }, (): [string, string] => ["paragraph", "\u0001".repeat(300)]));
  doc.segments.forEach(block => { block.locator = "\u0001".repeat(300); });
  const group = sourceReadingGroups(doc)[0], first = readSourceGroup(doc, startSourceReading(doc, "escaped"), { groupId: group.id });
  assert.ok(Buffer.byteLength(JSON.stringify(first.result), "utf8") <= 48000);
  assert.ok(first.result.selections.length <= 32);
  assert.ok(first.result.selections.length > 0);
  assert.ok(first.result.nextCursor);
  const small = document(Array.from({ length: 65 }, (): [string, string] => ["paragraph", "x"]));
  assert.deepEqual(sourceReadingGroups(small).map(group => group.spans.length), [64, 1]);
  assert.equal(readSourceGroup(small, startSourceReading(small, "small"), { groupId: sourceReadingGroups(small)[0].id }).result.selections.length, 32);
});

test("only issued ranges resolve and contiguous unions never bridge unread gaps", () => {
  const doc = document([["paragraph", "a".repeat(14000)], ["paragraph", "second"], ["paragraph", "third"]]);
  const group = sourceReadingGroups(doc)[0];
  const first = readSourceGroup(doc, startSourceReading(doc, "task"), { groupId: group.id });
  const second = readSourceGroup(doc, first.state, { groupId: group.id, after: first.result.nextCursor });
  const third = readSourceGroup(doc, second.state, { groupId: group.id, after: second.result.nextCursor });
  assert.throws(() => resolveSourceSelections(doc, third.state, ["s999"]), /actually delivered/);
  assert.throws(() => resolveSourceSelections(doc, startSourceReading(doc, "foreign-task"), ["s1"]), /actually delivered/);
  assert.throws(() => resolveSourceSelections(doc, { ...third.state, taskId: "foreign-task" }, ["s1"]), /actually delivered/);
  assert.throws(() => resolveSourceSelections(doc, third.state, ["s1", "s1"]), /unique/);
  const all = resolveSourceSelections(doc, third.state, third.state.selections.map(selection => selection.selectionId));
  const joined = contiguousSourcePassages(doc, all);
  assert.equal(joined.length, 1); assert.equal(joined[0].spans.length, 3);
  assert.equal(joined[0].spans[0].quote, "a".repeat(14000));
  assert.equal(contiguousSourcePassages(doc, [all[0], all[2]]).length, 2);
  const corrupted = structuredClone(third.state); corrupted.selections[0].quote = "unread";
  assert.throws(() => resolveSourceSelections(doc, corrupted, ["s1"]), /actually delivered/);
  assert.throws(() => resolveSourceSelections({ ...doc, sha256: "changed" }, third.state, ["s1"]), /source changed/);
});

/** Reporting-guideline checklists (checklists.ts): the official numbering, the declarations, and what a record needs. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CorrectableToolInput } from "./errors.ts";
import { GUIDELINES, checklistItems, locate, recordItem } from "./checklists.ts";
import { readSourceGroup, sourceReadingGroups, startSourceReading } from "./source-reading.ts";

test("each checklist keeps the official item numbering; declarations fill what the guideline lacks", () => {
  const numbered = (id: string) => new Set(GUIDELINES[id].items.map(i => i.id.replace(/[a-z]$/, ""))).size;
  assert.deepEqual(Object.keys(GUIDELINES).map(id => [id, numbered(id), GUIDELINES[id].items.length]), [
    ["consort-2025", 30, 42], ["prisma-2020", 27, 42], ["strobe", 22, 34], ["prisma-scr", 22, 22], ["coreq", 32, 32], ["srqr", 21, 21]]);
  for (const g of Object.values(GUIDELINES)) {
    assert.equal(new Set(g.items.map(i => i.id)).size, g.items.length, `${g.id}: unique item IDs`);
    assert.ok(g.items.every(i => i.section && i.topic && i.ask), `${g.id}: every item has a section, topic and look-for line`);
  }
  const declarations = (id: string) => checklistItems(GUIDELINES[id]).filter(i => i.section === "Declarations").map(i => `${i.id} ${i.topic}`);
  assert.deepEqual(declarations("consort-2025"), ["D1 Ethics approval", "D2 Consent"]);
  assert.deepEqual(declarations("srqr"), ["D1 Data availability", "D2 Registration"]);
  assert.equal(declarations("coreq").length, 6);
});

test("found needs issued selections (an excerpt must be in the selection); the others need a note", () => {
  const document = { sha256: "synthetic-checklist", segments: [
    { segment_id: "seg-00001", locator: "p:1", kind: "paragraph", text: "The trial was registered at ISRCTN12345678 on 1 May 2024." },
    { segment_id: "seg-00002", locator: "p:2", kind: "paragraph", text: "The ethics committee approved the protocol." }] };
  let reading = startSourceReading(document, "checklist-consort-2025");
  const read = readSourceGroup(document, reading, { groupId: sourceReadingGroups(document)[0].id });
  reading = read.state;
  const consort = GUIDELINES["consort-2025"], s1 = read.result.selections[0].selectionId;
  const record = (input: object) => recordItem(document, reading, consort, undefined, input as any);
  assert.deepEqual(record({ item: "2", status: "found", evidence: [{ selection: s1, excerpt: "registered at ISRCTN12345678" }] }).evidence,
    [{ selectionId: s1, blockId: "seg-00001", locator: "p:1", quote: "registered at ISRCTN12345678" }]);
  assert.equal(record({ item: "8", status: "not_found", note: "Searched the methods and acknowledgements." }).note, "Searched the methods and acknowledgements.");
  const fails = (input: object, message: RegExp) => assert.throws(() => record(input),
    (e: unknown) => e instanceof CorrectableToolInput && message.test(e.message));
  fails({ item: "2", status: "found", evidence: [{ selection: s1, excerpt: "registered in ISRCTN" }] }, /must be copied from that selection/);
  fails({ item: "2", status: "found", evidence: [{ selection: "s99" }] }, /checklist_read issued/);
  fails({ item: "2", status: "found" }, /needs evidence/);
  fails({ item: "8", status: "not_found" }, /where you looked/);
  fails({ item: "99", status: "not_found", note: "x" }, /Unknown item 99 in CONSORT 2025/);
});

test("an excerpt retyped with other case, dashes, quotes or spacing is found, and the source's own text is kept", () => {
  const text = "Results: OR 0.51 (95% CI 0.27–0.96), the “primary”  outcome.";
  assert.equal(locate(text, "OR 0.51 (95% CI 0.27-0.96)"), "OR 0.51 (95% CI 0.27–0.96)");
  assert.equal(locate(text, 'the "primary" outcome'), "the “primary”  outcome");
  assert.equal(locate(text, "results: or 0.51"), "Results: OR 0.51", "case is ignored; the source's case is kept");
  assert.equal(locate(text, "OR 0.52"), null);
  assert.equal(locate(text, " "), null);
});

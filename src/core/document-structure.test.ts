/** Where a document's parts are (document-structure.ts); synthetic documents only. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ABSTRACT_MAX, correctionProblem, detectStructure, documentStructure, formHeading, headingLabel, referenceLike } from "./document-structure.ts";
import { localReport, partitionSegments } from "./references.ts";
import { blocks } from "./schema.ts";
import { sourceReadingGroups } from "./source-reading.ts";

type Row = [string, string];
const doc = (rows: Row[], format = "pdf") => ({ format, sha256: "synthetic-structure", segments: rows.map(([kind, text], i) => ({
  segment_id: `seg-${String(i + 1).padStart(5, "0")}`, locator: kind === "footnote" ? `page:1/note:${i + 1}` : `page:1/block:${i + 1}`, kind, text })) });
const roles = (d: ReturnType<typeof doc>) => detectStructure(d).roles.map(r => `${r.section}${r.heading ? `:${r.heading}` : ""}`);
const P = (text: string): Row => ["page_block", text];

const ENTRIES = [
  "Smith J, Lee K. Pilot reminders in rural clinics. J Rural Health. 2019;12(3):45-52. doi:10.1000/jrh.2019.3",
  "Park S. Navigation and missed appointments. Health Serv Res. 2020;55:101-9.",
  "Kim H, Choi Y. Clinic attendance. Oxford: Oxford University Press; 2018.",
  "World Health Organization. Guidance on reminders. Geneva: WHO Press; 2017.",
  "Jones A. Ferry timetables. Transp Rev. 2015;35(2):200-15. https://doi.org/10.1000/tr.35",
  "김철수. 예약 부도와 의료 이용. 한국보건학회지. 2021;9(1):1-10.",
];

test("headings by form: capitals or numbering, a short line, not a caption, and followed by a new sentence", () => {
  assert.ok(formHeading("INTRODUCTION", "Imagine you are…"));
  assert.ok(formHeading("2.3 Data sources", "We used…"));
  assert.ok(formHeading("Ⅱ. 이론적 배경", "이 장에서는…"));
  assert.ok(formHeading("1) 자료 수집", "자료는…"));
  assert.ok(!formHeading("2. Principle", "of non-directive counselling…"), "a list item broken off mid-sentence");
  assert.ok(!formHeading("Selection", "It is…"), "title case alone is not enough");
  assert.ok(!formHeading("TABLE 1 OUTCOMES", "Rows show…"), "a caption");
  assert.ok(!formHeading("THE END.", "Next"), "closing punctuation");
  assert.ok(!formHeading("12 months later", "We…"), "a number that opens a sentence");
  assert.ok(!formHeading("CONCLUSIONS", undefined), "nothing follows");
  assert.equal(headingLabel("VII. REFERENCES:"), "references");
  assert.equal(headingLabel("제3장 결론"), "결론");
});

test("an abstract runs from its label to the next heading of any kind; its own parts do not end it", () => {
  const d = doc([["heading", "A TITLE SET LARGE"], P("ABSTRACT"), P("Eugenic selection is possible."), P("Background"),
    P("The abstract goes on."), P("INTRODUCTION"), P("Imagine a case."), P("Methods"), P("We read it.")]);
  assert.deepEqual(roles(d), ["body:layout", "abstract:label", "abstract", "abstract", "abstract", "body:label", "body", "body:label", "body"]);
  assert.deepEqual(blocks(d).map(b => b.section), ["body", "abstract", "abstract", "abstract", "abstract", "body", "body", "body", "body"]);
  // An inline label starts one too.
  assert.deepEqual(roles(doc([P("Abstract: We argue that it holds."), P("1. Introduction"), P("Text.")])), ["abstract", "body:label", "body"]);
});

test("an abstract no heading ends is body again, with a warning", () => {
  const d = doc([P("Abstract"), ...Array.from({ length: 8 }, () => P("x".repeat(ABSTRACT_MAX / 6)))]);
  const s = detectStructure(d);
  assert.ok(s.roles.every(r => r.section === "body"));
  assert.match(s.warnings[0], /^An abstract label was found at seg-00001 but no heading ended the abstract/);
});

test("a bibliography without a label is found by its entries at the end; prose citing works is not", () => {
  assert.ok(ENTRIES.every(referenceLike));
  assert.ok(!referenceLike("As Smith (2019) and Park (2020) argue, reminders help, and the review in a journal agrees with them on the whole point."));
  const d = doc([P("INTRODUCTION"), P("Reminders help (Smith 2019; Park 2020)."), P("CONCLUSIONS"), P("They should be adopted."), ...ENTRIES.map(P)]);
  const s = detectStructure(d);
  assert.deepEqual(s.roles.map(r => r.section), ["body", "body", "body", "body", ...ENTRIES.map(() => "references")]);
  assert.ok(s.roles.slice(4).every(r => r.sectionBasis === "content"));
  assert.match(s.warnings[0], /^No bibliography label was found; the entries from seg-00005 on/);
  const [, references, warnings] = partitionSegments(d.segments, s);
  assert.equal(references.length, ENTRIES.length);
  assert.deepEqual(warnings, ["The bibliography was found by the form of its entries, without a heading; check where it starts."]);
  // Fewer than five entries, or prose after them, finds none.
  assert.ok(detectStructure(doc([P("Text."), ...ENTRIES.slice(0, 3).map(P)])).roles.every(r => r.section === "body"));
  assert.ok(detectStructure(doc([...ENTRIES.map(P), P("One more paragraph of prose."), P("And another."), P("And a third.")])).roles
    .every(r => r.section === "body"));
  // Before an appendix.
  const appendix = detectStructure(doc([P("Text."), ...ENTRIES.map(P), P("APPENDIX A"), P("Extra tables follow here.")]));
  assert.deepEqual(appendix.roles.map(r => r.section), ["body", ...ENTRIES.map(() => "references"), "body", "body"]);
});

test("in a labelled bibliography a numbered line is an entry; a heading followed by entries stays; an appendix ends it", () => {
  const d = doc([P("Text [1]."), P("References"), P("1. Alpha study 10.1234/ab cd"), P("2. Beta. 2002."), P("국외문헌"),
    P(ENTRIES[0]), P(ENTRIES[1]), P("Appendix"), P("Tables.")], "docx");
  assert.deepEqual(roles(d), ["body", "references:label", "references", "references", "references:form", "references", "references",
    "body:label", "body"].map(r => r.replace("references:form", "references")));
  const [, references] = partitionSegments(d.segments, detectStructure(d));
  assert.deepEqual(references.map(r => r.text), ["1. Alpha study 10.1234/ab cd", "2. Beta. 2002.", "국외문헌", ENTRIES[0], ENTRIES[1]]);
});

test("notes: footnote blocks and a Notes section; the reference check reads PDF notes by their numbers", () => {
  const d = doc([P("A claim.[^1] Another.[^2]"), ["footnote", "Smith J. A study. J Test 2001;1:1-2."], P("More text."),
    ["footnote", "Ibid."], P("NOTES"), P("A paragraph note.")]);
  assert.deepEqual(roles(d), ["body", "notes", "body", "notes", "notes:label", "notes"]);
  d.segments[1].locator = "page:1/note:1"; d.segments[3].locator = "page:2/note:2";
  const report = localReport(d.segments, detectStructure(d));
  assert.equal(report.citation_style, "notes");
  assert.deepEqual(report.entries.map((e: any) => e.noteMarkers), [["[^1]", "[^2]"]], "Ibid. ties note 2 to note 1's work");
  // Reading groups put notes after the rest and never read furniture.
  const groups = sourceReadingGroups({ ...d, segments: [...d.segments, { segment_id: "seg-00007", locator: "page:2/block:9", kind: "page_furniture", text: "RUNNING HEAD" }] });
  assert.deepEqual(groups.map(g => g.section), ["body", "notes"]);
  assert.ok(!groups.some(g => g.spans.some(s => s.blockId === "seg-00007")));
});

test("corrections apply in order over a range; problems are named", () => {
  const d = doc([P("Title"), P("Body text."), P("Smith J. One. 2001."), P("Lee K. Two. 2002.")]);
  assert.equal(correctionProblem(d, [{ from: "seg-00009", to: "seg-00001", section: "body" }]), "Correction 1: unknown block seg-00009");
  assert.equal(correctionProblem(d, [{ from: "seg-00003", to: "seg-00002", section: "body" }]), "Correction 1: seg-00003 comes after seg-00002");
  assert.equal(correctionProblem(d, [{ from: "seg-00001", to: "seg-00001" }]), "Correction 1: set a section, the heading mark, or both");
  const s = documentStructure(d, [{ from: "seg-00003", to: "seg-00004", section: "references" }, { from: "seg-00001", to: "seg-00001", heading: true },
    { from: "seg-00004", to: "seg-00004", section: "excluded" }]);
  assert.deepEqual(s.roles.map(r => [r.section, r.sectionBasis, r.heading]), [["body", null, "agent"], ["body", null, null],
    ["references", "agent", null], ["excluded", "agent", null]]);
  assert.match(s.warnings.at(-1)!, /3 corrections by the agent/);
  const [, references, warnings] = partitionSegments(d.segments, s);
  assert.deepEqual([references.map(r => r.text), warnings], [["Smith J. One. 2001."], ["The bibliography's place was set by the agent."]]);
});

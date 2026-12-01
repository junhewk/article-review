/** Page furniture, notes and note markers in laid-out PDF pages (pdf-pages.ts); synthetic boxes only. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { PageBox, PdfChar } from "./pdf-layout.ts";
import { markNotes, pdfBlocks } from "./pdf-pages.ts";

type Part = [string, "body" | "sup"];
/** A box from printed lines; each part is body type (10 pt) or a raised 6 pt superscript. */
function box(lines: Part[][] | string, size = 10): PageBox {
  const rows: Part[][] = typeof lines === "string" ? lines.split("\n").map(l => [[l, "body"]]) : lines;
  const chars: PdfChar[] = [], glyphs: PageBox["glyphs"] = [];
  rows.forEach((parts, line) => {
    for (const [text, kind] of parts) for (const ch of text) {
      const height = kind === "sup" ? 6 : size, y0 = 700 - line * 12 + (kind === "sup" ? 4 : 0);
      chars.push({ text: ch, line, height, y0 });
      if (ch.trim()) glyphs.push({ height, font: "ABCDEF+Body-Regular" });
    }
    chars.push({ text: "\n", line });
  });
  return { text: chars.map(c => c.text).join(""), lines: rows.length, glyphs, chars };
}
const prose = (text: string) => box(text);
const small = (text: string) => box(text, 8);

function page(n: number, body: PageBox[], notes: PageBox[] = []): PageBox[] {
  return [prose(`RUNNING HEAD OF THE PAPER ${n}`), ...body, ...notes, prose("© A Publisher 2001")];
}

test("running heads, footers and page numbers are page furniture; notes leave the running text", () => {
  const pages = [
    page(1, [prose("A first paragraph that ends.\n"), prose("Another paragraph that ends here.")]),
    page(2, [box([[["Pilot work says so", "body"], ["1", "sup"], [" and more", "body"], ["2,3", "sup"], [".", "body"]]]),
      prose("The argument runs on to the next page and the")],
    [small("1 First note. See also"), small("the second line of note one. 2 Second note."), small("3 Third note starts here and")]),
    page(3, [prose("argument continues without a break."), box([[["A raised seven", "body"], ["7", "sup"], [" names no note.", "body"]]])],
    [small("continues on the next page."), small("4R. Author. A note glued to its number. 1999.")]),
    page(4, [prose("Closing words."), box([[["Back to note four", "body"], ["4", "sup"], [".", "body"]]])]),
  ];
  const blocks = pdfBlocks(pages);
  const furniture = blocks.flat().filter(b => b.kind === "page_furniture");
  assert.equal(furniture.length, 8, "a head and a footer on each page");
  assert.deepEqual(blocks.flat().filter(b => b.kind === "footnote").map(b => [b.locator, b.text]), [
    ["page:2/note:1", "First note. See also the second line of note one."],
    ["page:2/note:2", "Second note."],
    ["page:2/note:3", "Third note starts here and continues on the next page."],
    ["page:3/note:4", "R. Author. A note glued to its number. 1999."],
  ]);
  const text = blocks.flat().filter(b => b.kind !== "page_furniture" && b.kind !== "footnote").map(b => b.text);
  assert.ok(text.includes("Pilot work says so[^1] and more[^2][^3]."));
  assert.ok(text.includes("A raised seven7 names no note."), "a superscript that names no note stays as printed");
  assert.ok(text.includes("Back to note four[^4]."));
  assert.ok(text.includes("The argument runs on to the next page and the argument continues without a break."),
    "a paragraph broken by a page is joined across the notes and furniture between");
  // Furniture keeps its place: first and last on the page; notes come after the running text.
  assert.deepEqual(blocks[1].map(b => b.kind), ["page_furniture", "page_block", "page_block", "footnote", "footnote", "footnote", "page_furniture"]);
  assert.deepEqual(blocks[1].map(b => b.locator), ["page:2/block:1", "page:2/block:2", "page:2/block:3", "page:2/note:1",
    "page:2/note:2", "page:2/note:3", "page:2/block:4"]);
});

test("small numbered type after a bibliography heading is a reference list, not notes", () => {
  const pages = [1, 2, 3].map(n => page(n, [prose(`Body text of page ${n} that ends.`)]));
  pages[2].splice(2, 0, prose("References"), small("1 Smith J. A study. J Test 2001;1:1-2."), small("2 Lee K. Another. J Test 2002;2:3-4."));
  const blocks = pdfBlocks(pages).flat();
  assert.equal(blocks.filter(b => b.kind === "footnote").length, 0);
  assert.ok(blocks.some(b => b.text.startsWith("1 Smith J.")));
});

test("a box alone on its page, a short repeat and a two-page repeat are not furniture", () => {
  const lone = [1, 2, 3].map(() => [prose("The same lone paragraph.")]);
  assert.ok(pdfBlocks(lone).flat().every(b => b.kind !== "page_furniture"));
  const twice = [1, 2].map(n => [prose("Two pages only"), prose(`Text ${n}.`)]);
  assert.ok(pdfBlocks(twice).flat().every(b => b.kind !== "page_furniture"));
  const pageNumbers = [1, 2].map(n => [prose(`Text ${n}.`), prose(String(n))]);
  assert.deepEqual(pdfBlocks(pageNumbers).flat().map(b => b.kind), ["page_block", "page_furniture", "page_block", "page_furniture"]);
});

test("superscript runs: lists and ranges of known notes become markers; anything else stays as printed", () => {
  const labels = new Set(["1", "2", "3", "4", "5", "6"]);
  const run = (sup: string) => markNotes(box([[["Text", "body"], [sup, "sup"], [" after.", "body"]]]), labels).replace(/\n$/, "");
  assert.equal(run("1"), "Text[^1] after.");
  assert.equal(run("4–6"), "Text[^4][^5][^6] after.");
  assert.equal(run("1,3"), "Text[^1][^3] after.");
  assert.equal(run("9"), "Text9 after.");
  assert.equal(run("2,9"), "Text2,9 after.", "every number must name a note");
  assert.equal(markNotes(box("Plain 12 digits on the line."), labels), "Plain 12 digits on the line.\n");
});

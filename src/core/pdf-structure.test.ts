/** The structure pass over laid-out PDF boxes, against parsers.py's _pdf_blocks. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { oracle } from "./oracle.ts";
import type { PageBox } from "./pdf-layout.ts";
import { joinLines, structurePages } from "./pdf-structure.ts";

const glyphs = (n: number, height: number, font = "ABCDEF+Body-Regular") => Array.from({ length: n }, () => ({ height, font }));
const box = (text: string, height = 10, font?: string, lines = text.split("\n").filter(l => l.trim()).length): PageBox =>
  ({ text, lines, glyphs: glyphs(text.replace(/\s/g, "").length, height, font) });
const body = (text = "Body text that runs on\nacross three printed\nlines of a paragraph.\n") => box(text);
/** Enough body text that a heading font sets under 5% of the characters, as in a real paper. */
const filler = () => Array.from({ length: 20 }, () => body());

const python = (pages: PageBox[][]) => oracle([{ op: "core", module: "parsers", function: "_pdf_blocks",
  args: [pages.map(p => p.map(b => [b.text, b.lines, b.glyphs.map(g => [g.height, g.font])]))] }])[0].result;
const mine = (pages: PageBox[][]) => structurePages(pages).map(p => p.map(b => [b.text, b.kind]));

test("printed lines become running text: spaces, CJK, Hangul by the line's own space, hyphens kept, typography folded", () => {
  const cases: [string, string][] = [
    ["one line\nnext line\n", "one line next line"],
    ["  padded  \n\n  after a blank  \n", "padded after a blank"],
    ["日本語の\n文章\n", "日本語の文章"],
    ["관련\n되었다\n", "관련되었다"],
    ["위험인자가 \n주요 요인\n", "위험인자가 주요 요인"],
    ["well-\nknown\n", "well-known"],
    ["range 1-\n9\n", "range 1- 9"],
    ["end -\nnext\n", "end - next"],
    ["", ""],
    ["et\u00a0al. and Fig.\u202f1\n", "et al. and Fig. 1"],
    ["위험인자가\u00a0\n주요 요인\n", "위험인자가 주요 요인"],
    ["\u201cquoted\u201d and \u2018single\u2019, \u201elow\u201c, don\u2019t\n", '"quoted" and \'single\', "low", don\'t'],
    ["em\u2014dash and en\u2013dash\u2026\n", "em\u2014dash and en\u2013dash\u2026"],
  ];
  for (const [raw, want] of cases) assert.equal(joinLines(raw), want, JSON.stringify(raw));
  assert.deepEqual(oracle(cases.map(([raw]) => ({ op: "core", module: "parsers", function: "_join_lines", args: [raw] }))).map(a => a.result),
    cases.map(([, want]) => want));
});

test("a short box set larger than its font's body, or bold in a plain document, is a heading", () => {
  const pages: PageBox[][] = [[
    box("Introduction\n", 14, "Head-Sans"),          // a heading font, larger than the body
    body(), body(), body(),
    box("Methods\n", 10, "XYZABC+Body-Bold"),       // bold, body size
    box("Ends in a period.\n", 14, "Head-Sans"),     // a sentence, not a heading
    box("one\ntwo\nthree\n", 14, "Head-Sans"),       // three lines
    box("2024\n", 14, "Head-Sans"),                  // no letter
    box("Partly bold\n", 10),                        // plain, body size
  ], filler()];
  pages[0][8].glyphs[0].font = "Body-Bold";
  assert.deepEqual(mine(pages)[0].map(b => b[1]),
    ["heading", "page_block", "page_block", "page_block", "heading", "page_block", "page_block", "page_block", "page_block"]);
  assert.deepEqual(python(pages), mine(pages));
});

test("a font that sets much of the text is measured against itself", () => {
  // Latin set larger than Hangul, both body text: one-line Latin boxes are not headings.
  const latin = (t: string) => box(t, 10, "AAAAAA+Minion-Regular");
  const pages: PageBox[][] = [[box("본문 문단이 세 줄로\n이어지는 한국어\n텍스트입니다\n".repeat(4), 8.5, "BBBBBB+Batang"),
    latin("Kim A, Lee B. A study of things\n"), latin("Journal of Studies 2020;1:1-9\n"), latin("Influence factors\n")]];
  assert.deepEqual(mine(pages).flat().map(b => b[1]), ["page_block", "page_block", "page_block", "page_block"]);
  assert.deepEqual(python(pages), mine(pages));
});

test("a paragraph broken by a page is joined again; a sentence's end, a number or a heading stops it", () => {
  const pages: PageBox[][] = [
    [body("A paragraph that\ncontinues on the\nnext page with\n")],
    [body("the rest of it.\nAnd more lines\nhere.\n"), body("Ends with a number 12\nand then a\nfooter 3\n")],
    [body("not joined to the page number\nabove it at\nall.\n")],
    [],
    [box("Heading\n", 14, "Head-Sans")],
    [body("After a heading\nnothing joins\nacross it,\n")],
    [box("Results\n", 14, "Head-Sans"), body("no join\nafter a\nheading.\n")],
    filler(),
  ];
  const got = mine(pages);
  assert.equal(got[0][0][0], "A paragraph that continues on the next page with the rest of it. And more lines here.");
  assert.equal(got[1].length, 1);
  assert.equal(got[2].length, 1);
  assert.equal(got[5].length, 1);
  assert.deepEqual(python(pages), got);
});

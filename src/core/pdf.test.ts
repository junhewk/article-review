/** Stage 7: PDFs built here, opened by the TypeScript core (pdf.js) and by the Python core (pdfminer). */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { oracle } from "./oracle.ts";
import { ReviewError } from "./errors.ts";
import { openDocument } from "./findings.ts";
import { unfloat32 } from "./pdf.ts";

const scratch = (t: TestContext) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "crp-pdf-")); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

type Page = { content: string; rotate?: number; box?: number[]; xobjects?: Record<string, number> };
/**
 * A PDF with standard fonts F1–F3 and a font with its own descriptor (F4, objects 3–7); pages may
 * be a function that adds further objects (images, forms) and returns the pages that use them.
 */
function pdf(pages: Page[] | ((add: (body: string) => number) => Page[])): Buffer {
  const objects: string[] = [];
  const add = (body: string) => { objects.push(body); return objects.length; };
  const catalog = add(""), tree = add("");
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>");
  const f3 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>");
  const descriptor = add("<< /Type /FontDescriptor /FontName /Synthetic-Serif /Flags 34 /FontBBox [-100 -300 1000 900] /ItalicAngle 0 /Ascent 900 /Descent -300 /CapHeight 700 /StemV 80 >>");
  const f4 = add(`<< /Type /Font /Subtype /TrueType /BaseFont /Synthetic-Serif /FirstChar 32 /LastChar 126 /Widths [${Array.from({ length: 95 }, (_, i) => 400 + (i * 37) % 300).join(" ")}] /FontDescriptor ${descriptor} 0 R /Encoding /WinAnsiEncoding >>`);
  const kids = (typeof pages === "function" ? pages(add) : pages).map(p => {
    const content = add(`<< /Length ${Buffer.byteLength(p.content, "latin1")} >>\nstream\n${p.content}\nendstream`);
    const xobjects = Object.entries(p.xobjects ?? {}).map(([k, v]) => `/${k} ${v} 0 R`).join(" ");
    return add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [${(p.box ?? [0, 0, 612, 792]).join(" ")}] ${p.rotate ? `/Rotate ${p.rotate}` : ""} /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R /F3 ${f3} 0 R /F4 ${f4} 0 R >> /XObject << ${xobjects} >> >> /Contents ${content} 0 R >>`);
  });
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;
  objects[tree - 1] = `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => { offsets.push(Buffer.byteLength(out, "latin1")); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const para = (font: string, size: number, x: number, y: number, lines: string[], leading = size * 1.2) =>
  `BT /${font} ${size} Tf ${leading} TL ${x} ${y} Td ${lines.map((l, i) => `${i ? "T* " : ""}(${l}) Tj`).join(" ")} ET`;

const TEXT = [
  // Two columns of running text, a heading, footnote-sized type, a page number.
  [para("F1", 16, 72, 720, ["A synthetic heading"]),
    para("F2", 10, 72, 690, ["The first column runs on for a few lines of text,", "with words set by real spaces between them and", "a last line that stops short."]),
    para("F2", 10, 320, 690, ["The second column starts at the same height and", "continues its own paragraph, which is read after", "the first column ends."]),
    para("F2", 7, 72, 90, ["1 A footnote in small type at the foot of the page."]), para("F1", 9, 300, 40, ["1"])].join("\n"),
  // Spacing operators: TJ kerning (words set without spaces), Tc, Tw, Tz, ', ", Ts superscripts.
  ["BT /F2 11 Tf 72 700 Td [(Kerned)-280(words)-250(without)-300(spaces)20(,)-260(tight)] TJ ET",
    "BT /F2 11 Tf 2 Tc 72 670 Td (Character spacing widens this line) Tj ET",
    "BT /F2 11 Tf 6 Tw 72 640 Td (Word spacing widens the gaps here) Tj ET",
    "BT /F2 11 Tf 70 Tz 72 610 Td (Horizontal scaling narrows this line) Tj ET",
    "BT /F2 11 Tf 14 TL 72 580 Td (A line, then) Tj (a quoted next line) ' ET",
    "BT /F2 11 Tf 72 520 Td (E = mc) Tj 5 Ts /F2 7 Tf (2) Tj 0 Ts /F2 11 Tf ( and H) Tj -2 Ts /F2 7 Tf (2) Tj 0 Ts /F2 11 Tf (O) Tj ET",
    "BT /F3 10 Tf 72 480 Td (Monospaced   text   with   runs   of   spaces) Tj ET",
    "BT /F4 12 Tf 72 440 Td (A font with its own descriptor and widths) Tj ET",
    "BT /F1 10 Tf 0 Tc 0 Tw 100 Tz 72 400 Td 0 -14 TD (TD sets the leading) Tj T* (for this next line) Tj ET"].join("\n"),
  // The graphics state: cm scaling and translation, q/Q, a rotated line, text matrices.
  ["q 1.5 0 0 1.5 50 400 cm BT /F1 10 Tf 0 0 Td (Scaled by the current matrix) Tj ET Q",
    "BT /F1 10 Tf 72 300 Td (Back at the normal scale) Tj ET",
    "q 0 1 -1 0 500 200 cm BT /F1 10 Tf 0 0 Td (Turned a quarter) Tj ET Q",
    "BT /F2 10 Tf 1 0 0 1 72 250 Tm (Placed by Tm) Tj 1 0 0 1 72 236 Tm (and again below) Tj ET",
    "BT /F2 10 Tf 1 0.2 0 1 72 200 Tm (A skewed line of text) Tj ET"].join("\n"),
];

/**
 * Deliberate differences from Python's reading (pdf-pages.ts, and the typeface rule in
 * pdf-structure.ts): a heading set in a face of its own is a heading, and so is the one short line
 * set in its own font before a line that opens in capitals; the small numbered line at
 * the foot of the page is note 1, located page:N/note:1 and without its number; the bare page
 * number is page furniture. Blocks keep their order; block numbers skip notes.
 */
function pagesPass(want: any): any {
  const out = structuredClone(want), counts = new Map<string, number>();
  for (const s of out.segments ?? []) {
    const page = s.locator.split("/")[0], note = /^(\d+) (A footnote .*)$/.exec(s.text);
    if (note) { Object.assign(s, { kind: "footnote", locator: `${page}/note:${note[1]}`, text: note[2] }); continue; }
    if (s.text === "A synthetic heading" || s.text.startsWith("A f o n t w i t h i t s o w n")) s.kind = "heading";
    if (/^\d+$/.test(s.text)) s.kind = "page_furniture";
    counts.set(page, (counts.get(page) ?? 0) + 1);
    s.locator = `${page}/block:${counts.get(page)}`;
  }
  return out;
}

test("text, spacing and the graphics state come out as pdfminer lays them out", async t => {
  const dir = scratch(t), files: string[] = [];
  const rotated = (rotate: number) => ({ rotate, content: para("F2", 10, 72, 700, ["A rotated page keeps its reading order", "within each block of text."]) });
  const docs: Record<string, Page[]> = {
    "columns.pdf": [{ content: TEXT[0] }],
    "spacing.pdf": [{ content: TEXT[1] }],
    "state.pdf": [{ content: TEXT[2] }],
    "rotated.pdf": [rotated(90), rotated(180), rotated(270), { content: TEXT[0], box: [-20, -30, 600, 800] }],
    "empty.pdf": [{ content: "" }, { content: "BT /F1 10 Tf 72 700 Td (   ) Tj ET" }, { content: para("F1", 10, 72, 700, ["One short line."]) }],
  };
  for (const [name, pages] of Object.entries(docs)) { fs.writeFileSync(path.join(dir, name), pdf(pages)); files.push(name); }
  const want = oracle(files.map(f => ({ op: "core", module: "findings", function: "open_document", args: [{ path: path.join(dir, f) }] })));
  for (const [i, f] of files.entries()) {
    assert.ok("result" in want[i], `${f}: ${want[i].error}`);
    assert.deepEqual(await openDocument(path.join(dir, f)), pagesPass(want[i].result), f);
  }
});

test("forms and images: text in a form is left out, images are counted at any depth", async t => {
  const dir = scratch(t), file = path.join(dir, "figures.pdf");
  fs.writeFileSync(file, pdf((add): Page[] => {
    const img = add("<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 4 >>\nstream\n\x00\xff\xff\x00\nendstream");
    const inner = "BT /F1 9 Tf 10 10 Td (Text inside a nested form) Tj ET q 20 0 0 20 0 0 cm /Im0 Do Q";
    const nested = add(`<< /Type /XObject /Subtype /Form /BBox [0 0 100 100] /Resources << /Font << /F1 3 0 R >> /XObject << /Im0 ${img} 0 R >> >> /Length ${inner.length} >>\nstream\n${inner}\nendstream`);
    const outer = "BT /F1 9 Tf 0 0 Td (Text inside a form) Tj ET q 40 0 0 40 0 0 cm /Im0 Do Q /Fx1 Do";
    const form = add(`<< /Type /XObject /Subtype /Form /BBox [0 0 200 200] /Matrix [1 0 0 1 50 50] /Resources << /Font << /F1 3 0 R >> /XObject << /Im0 ${img} 0 R /Fx1 ${nested} 0 R >> >> /Length ${outer.length} >>\nstream\n${outer}\nendstream`);
    return [
      { content: [para("F1", 11, 72, 700, ["A caption above the figure."]), "q 100 0 0 100 72 400 cm /Im0 Do Q /Fm0 Do",
        "q 10 0 0 10 300 300 cm BI /W 2 /H 2 /CS /G /BPC 8 ID \x00\xff\xff\x00 EI Q",
        "q 10 0 0 10 330 300 cm /Im0 Do Q q 10 0 0 10 350 300 cm /Im0 Do Q", para("F1", 11, 72, 380, ["Text after the figure."])].join("\n"),
        xobjects: { Im0: img, Fm0: form } },
      { content: "q 200 0 0 200 100 100 cm /Im0 Do Q", xobjects: { Im0: img } },
    ];
  }));
  const [want] = oracle([{ op: "core", module: "findings", function: "open_document", args: [{ path: file }] }]);
  assert.ok("result" in want, want.error);
  const got = await openDocument(file);
  assert.deepEqual(got, want.result);
  assert.ok(got.warnings.some(w => /^page 1 contains \d+ embedded image/.test(w)) && !got.segments.some(s => s.text.includes("inside")));
});

test("the \" operator starts a new line, as the PDF specification says; pdfminer stays on the line", async t => {
  const file = path.join(scratch(t), "quote.pdf");
  fs.writeFileSync(file, pdf([{ content: "BT /F2 11 Tf 14 TL 72 580 Td (First line) Tj 0 0 (second line) \" ET" }]));
  const [want] = oracle([{ op: "core", module: "findings", function: "open_document", args: [{ path: file }] }]);
  assert.deepEqual(want.result.segments.map((s: { text: string }) => s.text), ["First linesecond line"]);
  assert.deepEqual((await openDocument(file)).segments.map(s => s.text), ["First line second line"]);
});

test("a PDF without pages, and a file that is not a PDF, are refused as Python refuses them", async t => {
  const dir = scratch(t);
  fs.writeFileSync(path.join(dir, "none.pdf"), pdf([]));
  fs.writeFileSync(path.join(dir, "broken.pdf"), "%PDF-1.4\nthis is not a PDF body\n");
  const want = oracle(["none.pdf", "broken.pdf"].map(f => ({ op: "core", module: "findings", function: "open_document", args: [{ path: path.join(dir, f) }] })));
  const mine = async (f: string) => { try { await openDocument(path.join(dir, f)); return null; } catch (e) { return e; } };
  const none = await mine("none.pdf"), broken = await mine("broken.pdf");
  assert.ok(none instanceof ReviewError && broken instanceof ReviewError);
  assert.equal(none.message, want[0].error);
  // The parsers' own words for a broken file differ (pdf.js here, pdfminer there).
  assert.match(want[1].error, /^cannot parse PDF broken\.pdf: |^PDF contains no pages$/);
  assert.match(broken.message, /^cannot parse PDF broken\.pdf: |^PDF contains no pages$/);
});

test("a 32-bit float from pdf.js is read back as the decimal the content stream wrote", () => {
  for (const d of [51.0236, 701.0508, 8.5, 0.1, 595.276, -12.75, 1e-3, 1234.567, 0, 1]) assert.equal(unfloat32(Math.fround(d)), d);
  // Eight significant digits are past what a 32-bit float tells apart: the nearest short decimal is read.
  assert.equal(unfloat32(Math.fround(1234.5678)), 1234.5677);
  assert.equal(unfloat32(0.1 + 0.2), 0.1 + 0.2, "a value that is not a 32-bit float is left alone");
});

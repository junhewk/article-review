/** Stage 3 against the Python core: each synthetic file is opened here and by crp_core.findings. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { strToU8, zipSync, type Zippable } from "fflate";
import { oracle as rawOracle } from "./oracle.ts";
import { ReviewError } from "./errors.ts";
import { openDocument, openParsedDocument, openStoredDocument } from "./findings.ts";

const kindOf = (e: unknown) => e instanceof ReviewError ? "ReviewError" : "other";
const oracle = (cases: object[]) => rawOracle(cases).map((r: any) => "type" in r ? { ...r, type: r.type === "ReviewError" ? "ReviewError" : "other" } : r);
const mine = (f: () => unknown) => { try { return { result: f() }; } catch (e) { return { error: (e as Error).message, type: kindOf(e) }; } };
const mineAsync = async (f: () => Promise<unknown>) => { try { return { result: await f() }; } catch (e) { return { error: (e as Error).message, type: kindOf(e) }; } };
const scratch = (t: TestContext) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "crp-docs-")); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const call = (fn: string, args: unknown[]) => ({ op: "core", module: "findings", function: fn, args });

/** A fixed time (local, so the same in any zone): the same bytes every run, as Python's recorded answers need. */
const zip = (files: Zippable) => zipSync(files, { mtime: new Date(1980, 0, 1) });
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const docx = (body: string, extra: Record<string, string | Uint8Array> = {}, document?: string | Uint8Array) => zip({
  "[Content_Types].xml": strToU8("<Types/>"),
  "word/document.xml": typeof document === "object" ? document : strToU8(document ?? `<?xml version="1.0" encoding="UTF-8"?><w:document ${W} xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><w:body>${body}</w:body></w:document>`),
  ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, typeof v === "string" ? strToU8(v) : v])),
});
const p = (text: string, style = "", extra = "") => `<w:p>${style || extra ? `<w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ""}${extra}</w:pPr>` : ""}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const xlsx = (sheets: string, rels: string, parts: Record<string, string>) => zip({
  "xl/workbook.xml": strToU8(`<workbook ${S}><sheets>${sheets}</sheets></workbook>`),
  "xl/_rels/workbook.xml.rels": strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`),
  ...Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)])),
});
const rel = (id: string, target: string) => `<Relationship Id="${id}" Target="${target}" Type="worksheet"/>`;
const sheet = (rows: string) => `<worksheet ${S}><sheetData>${rows}</sheetData></worksheet>`;
const utf16 = (s: string) => { const b = Buffer.from("\ufeff" + s, "utf16le"); return new Uint8Array(b); };

const FILES: Record<string, string | Uint8Array> = {
  "plain.md": "# Introduction\n\nFirst claim.\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n## Methods ##\n\n![fig](a.png)\n",
  "bom-crlf.md": "\ufeff# Title\r\n\r\nLine one\r\nLine two\r\n\r\n   #NotHeading\n",
  "separators.md": "Para\u2028same line?\n\nA\x1cB\n\n\x85\n\n  \u3000indented\u3000  \n",
  "notes.md": "# Body\n\nA claim.[^1] Another.[^n2]\n\n[^1]: Lee J. Synthetic Book (Seoul, 2001), 4.\n[^n2]: First line\n  continued lazily.\n\n    Indented second paragraph.\n\nAfter.\n\n[^x]:\n",
  "long-heading.md": `# ${"가".repeat(200)}😀\n\nbody\n`,
  "empty.md": "\n\n   \n",
  "plain.txt": "One\ntwo\n\n\n three \t tabs\t\n\n",
  "empty.txt": "",
  "bad.md": new Uint8Array([0x23, 0x20, 0xff, 0xfe, 0x0a]),
  "basic.docx": docx(p("Methods", "Heading1") + p("We sampled 42 records.") + `<w:tbl><w:tr><w:tc>${p("Group")}</w:tc><w:tc>${p("n")}</w:tc></w:tr><w:tr><w:tc>${p("A")}</w:tc><w:tc>${p("")}</w:tc></w:tr></w:tbl>` + p("  spaced\t text  ") + "<w:p/>"),
  "styles.docx": docx(p("Localized", "a1") + p("Child", "c2") + p("Numbered", "3") + p("Outlined", "", '<w:outlineLvl w:val="0"/>') + p("Body outline", "Heading1", '<w:outlineLvl w:val="9"/>') + p("Title text", "Title"), {
    "word/styles.xml": `<w:styles ${W}><w:style w:type="paragraph" w:styleId="a1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="c2"><w:basedOn w:val="a1"/></w:style><w:style w:type="paragraph" w:styleId="3"><w:pPr><w:outlineLvl w:val="2"/></w:pPr></w:style><w:style w:type="character" w:styleId="Heading1"/></w:styles>` }),
  "inherited.docx": docx(p("Methods", "custom") + p("Synthetic body.", "body") + p("Not a heading.", "cycle-a"), {
    "word/styles.xml": `<w:styles ${W}><w:style w:type="paragraph" w:styleId="base"><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="custom"><w:basedOn w:val="base"/></w:style><w:style w:type="paragraph" w:styleId="body"><w:basedOn w:val="base"/><w:pPr><w:outlineLvl w:val="9"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="cycle-a"><w:basedOn w:val="cycle-b"/></w:style><w:style w:type="paragraph" w:styleId="cycle-b"><w:basedOn w:val="cycle-a"/></w:style></w:styles>` }),
  "hashes.txt": "# not a heading\nstill first\n\n\nSecond paragraph.\n",
  "runs.docx": docx(`<w:p><w:r><w:t>a</w:t><w:tab/><w:t>b</w:t><w:br/><w:t>c</w:t><w:cr/></w:r><m:oMath><m:r><m:t>x+y</m:t></m:r></m:oMath><w:r><w:t>&#xD55C;&lt;&amp;&#65;<![CDATA[<c>]]>z</w:t><!-- note --><w:t>!</w:t><w:footnoteReference w:id="2"/><w:endnoteReference w:id="1"/></w:r></w:p>`, {
    "word/footnotes.xml": `<w:footnotes ${W}><w:footnote w:id="-1"><w:p><w:r><w:t>sep</w:t></w:r></w:p></w:footnote><w:footnote w:id="0"><w:p/></w:footnote><w:footnote w:id="2"><w:p><w:r><w:t>Note two.</w:t></w:r></w:p></w:footnote></w:footnotes>`,
    "word/endnotes.xml": `<w:endnotes ${W}><w:endnote w:id="1"><w:p><w:r><w:t>Ibid.</w:t></w:r></w:p></w:endnote></w:endnotes>`, "word/media/image1.png": "png" }),
  "prefix.docx": docx("", {}, `<x:document xmlns:x="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><x:body><x:p><x:r><x:t>Other prefix</x:t></x:r></x:p></x:body></x:document>`),
  "utf16.docx": docx("", {}, utf16(`<?xml version="1.0" encoding="UTF-16"?><w:document ${W}><w:body>${p("한국어 UTF-16")}</w:body></w:document>`)),
  "doctype.docx": docx("", {}, `<?xml version="1.0"?><!DOCTYPE w:document><w:document ${W}><w:body>${p("dtd")}</w:body></w:document>`),
  "crlf.docx": docx("", {}, `<?xml version="1.0"?>\r\n<w:document ${W}>\r\n<w:body><w:p><w:r><w:t xml:space="preserve">line\r\nnext\rlast&#13;kept</w:t></w:r></w:p></w:body></w:document>`),
  "empty.docx": docx("<w:p/>"),
  "nobody.docx": docx("", {}, `<w:document ${W}/>`),
  "nodoc.docx": zip({ "a.txt": strToU8("x") }),
  "unsafe.docx": zip({ "word/document.xml": strToU8(`<w:document ${W}><w:body/></w:document>`), "../evil.txt": strToU8("x") }),
  "broken.docx": docx("", {}, `<w:document ${W}><w:body><w:p></w:body></w:document>`),
  "notzip.docx": "plain text named .docx",
  "book.xlsx": xlsx(`<sheet name="Data" r:id="r1"/><sheet name="Hidden" state="hidden" r:id="r2"/><sheet name="Missing" r:id="r9"/>`, rel("r1", "worksheets/sheet1.xml") + rel("r2", "/xl/worksheets/sheet2.xml"), {
    "xl/sharedStrings.xml": `<sst ${S}><si><t>Group</t></si><si><r><t>Ri</t></r><r><t>ch</t></r><rPh><t>phon</t></rPh></si></sst>`,
    "xl/worksheets/sheet1.xml": sheet(`<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>-1</v></c><c r="D1" t="s"><v>9</v></c></row><row><c t="b"><v>1</v></c><c t="inlineStr"><is><t>  in  line </t></is></c><c><f>SUM(A1:A3)</f><v>6</v></c><c><f>NOW()</f></c><c><v></v></c></row>`),
    "xl/worksheets/sheet2.xml": sheet(`<row r="7"><c r="A7"><v>3.5</v></c></row>`), "xl/externalLinks/externalLink1.xml": "<x/>", "xl/media/image1.png": "png" }),
  "unsafe.xlsx": xlsx(`<sheet name="S" r:id="r1"/>`, rel("r1", "../../etc/passwd"), {}),
  "nosheets.xlsx": zip({ "xl/workbook.xml": strToU8(`<workbook ${S}/>`), "xl/_rels/workbook.xml.rels": strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`) }),
  "nometa.xlsx": zip({ "xl/workbook.xml": strToU8("<workbook/>") }),
  "unsupported.rtf": "{\\rtf1}",
};

/**
 * Since the real-format corpus (2026-11-02) a DOCX's notes are numbered as Word shows them, by first
 * reference in the body, where Python labelled them by w:id. This rewrites Python's recorded DOCX
 * result to that rule, so everything else is still compared with Python.
 */
function wordNoteNumbers(want: any): any {
  if (want?.result?.format !== "docx") return want;
  const maps = { "": new Map<string, string>(), e: new Map<string, string>() };
  const number = (prefix: "" | "e", id: string) => { const m = maps[prefix]; if (!m.has(id)) m.set(id, String(m.size + 1)); return m.get(id)!; };
  const marks = (text: string) => text.replace(/\[\^(e?)([^\]]+)\]/g, (_, e, id) => `[^${e}${number(e, id)}]`);
  const segments = want.result.segments.map((seg: any) => seg.kind === "footnote" || seg.kind === "endnote" ? seg : { ...seg, text: marks(seg.text) });
  for (const seg of segments) if (seg.kind === "footnote" || seg.kind === "endnote") {
    const [, kind, e, id] = /^(footnote|endnote):(e?)(.*)$/.exec(seg.locator)!;
    seg.locator = `${kind}:${e}${number(e as "" | "e", id)}`; seg.text = marks(seg.text);
  }
  return { ...want, result: { ...want.result, segments } };
}

test("Markdown, text, DOCX and XLSX open into the Python core's blocks, warnings and errors", async t => {
  const dir = scratch(t), names = Object.keys(FILES);
  for (const [name, content] of Object.entries(FILES)) fs.writeFileSync(path.join(dir, name), content);
  const want = oracle(names.map(n => call("open_document", [{ path: path.join(dir, n) }])));
  // The XML parser's own words for a malformed part differ (expat here, fast-xml-parser there).
  const parserText = (r: any) => r?.error?.match(/^invalid (DOCX|XLSX) XML: /) ? { ...r, error: r.error.match(/^invalid \w+ XML: /)[0] } : r;
  for (const [i, n] of names.entries()) assert.deepEqual(parserText(await mineAsync(() => openDocument(path.join(dir, n)))), parserText(wordNoteNumbers(want[i])), n);
  // A missing file and a folder are refused alike.
  const [missing, folder] = oracle([call("open_document", [{ path: path.join(dir, "absent.md") }]), call("open_document", [{ path: dir }])]);
  assert.deepEqual(await mineAsync(() => openDocument(path.join(dir, "absent.md"))), missing);
  assert.deepEqual(await mineAsync(() => openDocument(dir)), folder);
});

test("plugin-parsed and stored sources are validated as the Python core validates them", t => {
  const dir = scratch(t), hwpx = path.join(dir, "m.hwpx"), md = path.join(dir, "m.md");
  fs.writeFileSync(hwpx, "synthetic"); fs.writeFileSync(md, "# T\n\nbody\n");
  const block = { locator: "heading:T/paragraph:1", kind: "paragraph", text: "본문 😀" };
  const parsed: unknown[][] = [
    [hwpx, "hwpx", [block], [], "hwpx@2"], [hwpx, "hwpx", [block], ["warn"], "hwpx@2", 3], [hwpx, "hwp", [block], [], "hwpx@2"], [md, "hwpx", [block], [], "hwpx@2"],
    [hwpx, "hwpx", [block], [], "HWPX"], [hwpx, "hwpx", [], [], "hwpx@2"], [hwpx, "hwpx", [block], [""], "hwpx@2"], [hwpx, "hwpx", [block], [], "hwpx@2", 0],
    [hwpx, "hwpx", [{ ...block, kind: "table" }], [], "hwpx@2"], [hwpx, "hwpx", [{ ...block, text: " pad " }], [], "hwpx@2"], [hwpx, "hwpx", [{ ...block, extra: 1 }], [], "hwpx@2"],
    [hwpx, "hwpx", [{ ...block, locator: "x".repeat(301) }], [], "hwpx@2"], [hwpx, "hwpx", [{ ...block, locator: "😀".repeat(300) }], [], "hwpx@2"],
  ];
  const sha = (oracle([call("open_document", [{ path: md }])])[0] as any).result.sha256;
  const record = { version: "source-1", sha256: sha, format: "markdown", parser: "creview", page_count: null, warnings: [], blocks: [{ block_id: "seg-00001", locator: "l", kind: "heading", text: "T" }] };
  const stored: unknown[] = [record, { ...record, version: "source-0" }, { ...record, sha256: "0" }, { ...record, format: "rtf" }, { ...record, parser: "" },
    { ...record, warnings: [1] }, { ...record, page_count: 0 }, { ...record, blocks: [] }, { ...record, blocks: [{ ...record.blocks[0], block_id: "seg-1" }] },
    { ...record, blocks: [record.blocks[0], record.blocks[0]] }, { ...record, blocks: [{ ...record.blocks[0], kind: "image" }] }, { ...record, blocks: [{ ...record.blocks[0], text: "  " }] }, null];
  const want = oracle([...parsed.map(a => call("open_parsed_document", [{ path: a[0] }, ...a.slice(1)])), ...stored.map(s => call("open_stored_document", [{ path: md }, s]))]);
  parsed.forEach((a, i) => assert.deepEqual(mine(() => openParsedDocument(a[0] as string, a[1], a[2], a[3], a[4], a[5] ?? null)), want[i], JSON.stringify(a.slice(1))));
  stored.forEach((s, i) => assert.deepEqual(mine(() => openStoredDocument(md, s)), want[parsed.length + i], JSON.stringify(s)));
});

test("DOCX notes are numbered as Word shows them, whatever ids the writing program gave them", async t => {
  const dir = scratch(t), file = path.join(dir, "notes.docx");
  const ref = (kind: string, id: number) => `<w:r><w:${kind}Reference w:id="${id}"/></w:r>`;
  const body = `<w:p><w:r><w:t>One</w:t></w:r>${ref("footnote", 21)}<w:r><w:t> two</w:t></w:r>${ref("footnote", 25)}${ref("endnote", 7)}</w:p>`
    + `<w:p><w:r><w:t>Again</w:t></w:r>${ref("footnote", 21)}</w:p>`;
  const notes = (kind: string, ids: number[]) => `<w:${kind}s ${W}>`
    + `<w:${kind} w:type="separator" w:id="0"><w:p><w:r><w:separator/></w:r></w:p></w:${kind}>`
    + `<w:${kind} w:type="continuationSeparator" w:id="1"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:${kind}>`
    + ids.map(id => `<w:${kind} w:id="${id}"><w:p><w:r><w:t>${kind} ${id}</w:t></w:r></w:p></w:${kind}>`).join("") + `</w:${kind}s>`;
  fs.writeFileSync(file, docx(body, { "word/footnotes.xml": notes("footnote", [25, 21, 30]), "word/endnotes.xml": notes("endnote", [7]) }));
  const segments = (await openDocument(file)).segments.map(s => [s.locator.replace(/^heading:Document\//, ""), s.text]);
  assert.deepEqual(segments, [
    ["paragraph:1", "One[^1] two[^2][^e1]"], ["paragraph:2", "Again[^1]"],
    ["footnote:2", "footnote 25"], ["footnote:1", "footnote 21"], ["footnote:3", "footnote 30"], ["endnote:e1", "endnote 7"],
  ], "first reference order; an unreferenced note follows; separators are not notes");
});

test("DOCX and host-parsed formats fold Word's curly quotes and no-break spaces, as a PDF does; Markdown keeps them", async t => {
  const dir = scratch(t), word = path.join(dir, "typo.docx"), hwpx = path.join(dir, "typo.hwpx"), md = path.join(dir, "typo.md");
  const typed = "\u201cQuoted\u201d and don\u2019t, et\u00a0al., Fig.\u202f1 \u2014 kept\u2026";
  const folded = '"Quoted" and don\'t, et al., Fig. 1 \u2014 kept\u2026';
  fs.writeFileSync(word, docx(p(typed))); fs.writeFileSync(hwpx, "synthetic"); fs.writeFileSync(md, `${typed}\n`);
  assert.deepEqual((await openDocument(word)).segments.map(s => s.text), [folded]);
  assert.deepEqual(openParsedDocument(hwpx, "hwpx", [{ locator: "l", kind: "paragraph", text: typed }], [], "hwpx@2").segments.map(s => s.text), [folded]);
  assert.deepEqual((await openDocument(md)).segments.map(s => s.text), [typed]);
});

test("a style's outline level is inherited, a style can cancel it, a basedOn cycle ends, and text keeps its #", async (t) => {
  const dir = scratch(t);
  for (const name of ["inherited.docx", "hashes.txt"]) fs.writeFileSync(path.join(dir, name), FILES[name]);
  assert.deepEqual((await openDocument(path.join(dir, "inherited.docx"))).segments.map(s => s.kind), ["heading", "paragraph", "paragraph"]);
  const text = await openDocument(path.join(dir, "hashes.txt"));
  assert.equal(text.format, "text");
  assert.deepEqual(text.segments.map(s => [s.locator, s.kind, s.text]), [["lines:1-2", "paragraph", "# not a heading\nstill first"], ["lines:5-5", "paragraph", "Second paragraph."]]);
  assert.deepEqual(text.warnings, []);
});

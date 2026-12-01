/**
 * core/src/crp_core/parsers.py: DOCX, XLSX, Markdown and text into blocks with stable locators,
 * and PDF through pdf.ts (pdf.js under pdfminer's layout analysis). Every rule is Python's: its whitespace, line breaks and regexes (compat/),
 * ElementTree's tags and text (compat/etree.ts), and zipfile's archive checks.
 */
import fs from "node:fs";
import path from "node:path";
import { unzipSync } from "fflate";
import { ReviewError } from "./errors.ts";
import { parsePdf } from "./pdf.ts";
import { pyRepr } from "./language.ts";
import { Element, fromstring, XmlError } from "./compat/etree.ts";
import * as re from "./compat/regex.ts";
import { cpSlice, strip } from "./compat/text.ts";
import { foldTypography } from "./typography.ts";

export const SUPPORTED_EXTENSIONS = new Set([".pdf", ".docx", ".xlsx", ".md", ".markdown", ".txt"]);
const WORD_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}";
const SHEET_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}";
const OFFICE_REL_NS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}";
const PACKAGE_REL_NS = "{http://schemas.openxmlformats.org/package/2006/relationships}";
const MAX_OFFICE_UNCOMPRESSED = 200 * 1024 * 1024;
export const MARKDOWN_NOTE = re.compile("^\\s{0,3}\\[\\^([^\\]\\s]+)\\]:\\s?(.*)$");
const MARKDOWN_HEADING = re.compile("^\\s{0,3}#{1,6}\\s+(.+?)\\s*$");

export type Segment = { segment_id: string; locator: string; kind: string; text: string };
export type ParsedDocument = { format: string; segments: Segment[]; warnings: string[]; page_count: number | null };

export const clean = (value: string) => strip(re.sub("[ \\t]+", " ", value.replace(/\r\n/g, "\n").replace(/\r/g, "\n")));
export const segment = (index: number, locator: string, text: string, kind = "paragraph"): Segment =>
  ({ segment_id: `seg-${String(index).padStart(5, "0")}`, locator, kind, text });

/** str.splitlines: Python also breaks at \v, \f, \x1c-\x1e, \x85, U+2028 and U+2029. */
export function splitlines(text: string): string[] {
  const lines = text.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** read_text(encoding="utf-8"): a byte order mark stays in the text, as with Python's utf-8. */
function readUtf8(file: string, message: string): string {
  const bytes = fs.readFileSync(file);
  try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new ReviewError(message); }
}

/** zipfile's view of an Office package, with the core's size and path rules. */
function officeArchive(file: string, label: string): Record<string, Uint8Array> {
  let total = 0;
  try {
    return unzipSync(fs.readFileSync(file), { filter(entry) {
      total += entry.originalSize;
      if (total > MAX_OFFICE_UNCOMPRESSED) throw new ReviewError(`${label} expands beyond the 200 MB safety limit`);
      const parts = entry.name.split("/");
      if (entry.name.startsWith("/") || parts.includes("..")) throw new ReviewError(`${label} contains an unsafe archive path`);
      return true;
    } });
  } catch (e) {
    if (e instanceof ReviewError) throw e;
    throw new ReviewError(`invalid ${label}: ${path.basename(file)}`);
  }
}

const xml = (files: Record<string, Uint8Array>, name: string, label: string) => {
  try { return fromstring(files[name]); } catch (e) {
    if (e instanceof XmlError) throw new ReviewError(`invalid ${label} XML: ${e.message}`);
    throw e;
  }
};

/**
 * The number Word shows for each footnote and endnote: their order of first reference in the
 * body, counted apart. A note's w:id is the writing program's own (pandoc starts at 21,
 * LibreOffice at 2, gaps follow deleted notes), so labelling by it would call the reader's note 1
 * "note 21". Notes nothing references follow in their file order.
 */
type NoteNumbers = { footnote: Map<string, string>; endnote: Map<string, string> };
function noteNumbers(body: Element): NoteNumbers {
  const numbers: NoteNumbers = { footnote: new Map(), endnote: new Map() };
  for (const node of body.iter()) {
    const kind = node.tag === `${WORD_NS}footnoteReference` ? "footnote" : node.tag === `${WORD_NS}endnoteReference` ? "endnote" : null;
    const id = kind ? node.get(`${WORD_NS}id`) : undefined;
    if (kind && typeof id === "string" && !numbers[kind].has(id)) numbers[kind].set(id, String(numbers[kind].size + 1));
  }
  return numbers;
}
const noteNumber = (numbers: NoteNumbers | undefined, kind: "footnote" | "endnote", id: string) => {
  if (!numbers) return id;
  if (!numbers[kind].has(id)) numbers[kind].set(id, String(numbers[kind].size + 1));
  return numbers[kind].get(id)!;
};

function wordText(element: Element, notes?: NoteNumbers): string {
  const parts: string[] = [];
  for (const node of element.iter()) {
    if (node.tag === `${WORD_NS}t` && node.text) parts.push(node.text);
    else if (node.tag === `${WORD_NS}tab`) parts.push("\t");
    else if (node.tag === `${WORD_NS}br` || node.tag === `${WORD_NS}cr`) parts.push("\n");
    else if (node.tag === `${WORD_NS}footnoteReference`) parts.push(`[^${noteNumber(notes, "footnote", node.get(`${WORD_NS}id`, "")!)}]`);
    // Endnotes are numbered apart from footnotes; their labels carry an "e".
    else if (node.tag === `${WORD_NS}endnoteReference`) parts.push(`[^e${noteNumber(notes, "endnote", node.get(`${WORD_NS}id`, "")!)}]`);
  }
  // Word's curly quotes and no-break spaces, folded as a PDF's (typography.ts).
  return clean(foldTypography(parts.join("")));
}

const paragraphStyle = (element: Element) => element.find(`${WORD_NS}pPr`)?.find(`${WORD_NS}pStyle`)?.get(`${WORD_NS}val`) ?? null;
function outlineHeading(element: Element): boolean | null {
  const level = element.find(`${WORD_NS}pPr/${WORD_NS}outlineLvl`);
  return level === null ? null : ["0", "1", "2", "3", "4", "5", "6", "7", "8"].includes(level.get(`${WORD_NS}val`) ?? "");
}
const headingName = (s: string) => s.toLowerCase().startsWith("heading") || s.toLowerCase().startsWith("title");

/** Resolve Word styles, whose IDs may be localized or numeric, without changing the DOCX. */
function wordHeadingStyles(files: Record<string, Uint8Array>): Map<string, boolean> {
  if (!files["word/styles.xml"]) return new Map();
  const root = xml(files, "word/styles.xml", "DOCX");
  const styles = new Map<string, Element>();
  for (const style of root.findall(`${WORD_NS}style`))
    if (style.get(`${WORD_NS}type`) === "paragraph" && style.get(`${WORD_NS}styleId`) !== undefined) styles.set(style.get(`${WORD_NS}styleId`)!, style);
  const heading = (styleId: string): boolean => {
    const seen = new Set<string>();
    while (styleId && !seen.has(styleId)) {
      seen.add(styleId);
      const style = styles.get(styleId);
      if (!style) return headingName(styleId);
      const outlined = outlineHeading(style);
      if (outlined !== null) return outlined;
      const label = style.find(`${WORD_NS}name`)?.get(`${WORD_NS}val`, "") ?? "";
      if (headingName(styleId) || headingName(label)) return true;
      styleId = style.find(`${WORD_NS}basedOn`)?.get(`${WORD_NS}val`, "") ?? "";
    }
    return false;
  };
  return new Map([...styles.keys()].map(id => [id, heading(id)]));
}

function wordParagraphHeading(element: Element, styles: Map<string, boolean>): boolean {
  const outlined = outlineHeading(element);
  if (outlined !== null) return outlined;
  const styleId = paragraphStyle(element) || "";
  return styles.has(styleId) ? styles.get(styleId)! : headingName(styleId);
}

export function parseDocx(file: string): ParsedDocument {
  const segments: Segment[] = [], warnings: string[] = [];
  const files = officeArchive(file, "DOCX");
  if (!files["word/document.xml"]) throw new ReviewError("DOCX has no word/document.xml");
  const root = xml(files, "word/document.xml", "DOCX");
  const body = root.find(`${WORD_NS}body`);
  if (!body) throw new ReviewError("DOCX has no document body");
  const headingStyles = wordHeadingStyles(files), notes = noteNumbers(body);
  let paragraphNumber = 0, tableNumber = 0, currentHeading = "Document";
  for (const child of body.children) {
    if (child.tag === `${WORD_NS}p`) {
      const text = wordText(child, notes);
      if (!text) continue;
      paragraphNumber++;
      const kind = wordParagraphHeading(child, headingStyles) ? "heading" : "paragraph";
      if (kind === "heading") currentHeading = cpSlice(text, 0, 160);
      segments.push(segment(segments.length + 1, `heading:${currentHeading}/paragraph:${paragraphNumber}`, text, kind));
    } else if (child.tag === `${WORD_NS}tbl`) {
      tableNumber++;
      child.findall(`${WORD_NS}tr`).forEach((row, i) => {
        const text = row.findall(`${WORD_NS}tc`).map(cell => wordText(cell, notes)).filter(Boolean).join(" | ");
        if (text) segments.push(segment(segments.length + 1, `table:${tableNumber}/row:${i + 1}`, text, "table_row"));
      });
    }
  }
  if (Object.keys(files).some(n => n.startsWith("word/media/"))) warnings.push("DOCX contains embedded images that require human inspection");
  for (const [kind, prefix] of [["footnote", ""], ["endnote", "e"]] as const) {
    if (!files[`word/${kind}s.xml`]) continue;
    for (const note of xml(files, `word/${kind}s.xml`, "DOCX").findall(`${WORD_NS}${kind}`)) {
      const id = note.get(`${WORD_NS}id`, "unknown")!;
      // Separators (negative ids, or typed separator/continuationSeparator) are not notes.
      if (id.startsWith("-") || ["separator", "continuationSeparator", "continuationNotice"].includes(note.get(`${WORD_NS}type`) ?? "")) continue;
      const text = wordText(note, notes);
      if (text) segments.push(segment(segments.length + 1, `${kind}:${prefix}${noteNumber(notes, kind, id)}`, text, kind));
    }
  }
  if (!segments.length) warnings.push("DOCX contains no extractable paragraphs or table rows");
  return { format: "docx", segments, warnings, page_count: null };
}

const xlsxText = (element: Element) => clean([...element.iter(`${SHEET_NS}t`)].map(n => n.text ?? "").join(""));

/** posixpath.normpath for a relative path. */
function normpath(p: string): string {
  const out: string[] = [];
  for (const part of p.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === ".." && out.length && out[out.length - 1] !== "..") out.pop(); else out.push(part);
  }
  return (p.startsWith("/") ? "/" : "") + out.join("/") || ".";
}

function xlsxTarget(target: string): string {
  const normalized = normpath(target.startsWith("/xl/") ? target.replace(/^\/+/, "") : "xl/" + target);
  if (normalized === ".." || normalized.startsWith("../") || !normalized.startsWith("xl/")) throw new ReviewError("XLSX contains an unsafe worksheet relationship");
  return normalized;
}

function xlsxCellValue(cell: Element, shared: string[]): string {
  const type = cell.get("t"), formula = cell.find(`${SHEET_NS}f`), node = cell.find(`${SHEET_NS}v`);
  const raw = node?.text ?? "";
  let value: string;
  if (type === "inlineStr") { const inline = cell.find(`${SHEET_NS}is`); value = inline ? xlsxText(inline) : ""; }
  else if (type === "s") {
    // int() takes surrounding whitespace, a sign and underscores between digits.
    const n = /^\s*[+-]?\d+(?:_\d+)*\s*$/.test(raw) ? Number(raw.replace(/_/g, "")) : NaN;
    value = Number.isInteger(n) && n >= -shared.length && n < shared.length ? shared[n < 0 ? shared.length + n : n] : `[invalid shared string ${raw}]`;
  } else if (type === "b") value = raw === "1" ? "TRUE" : "FALSE";
  else value = raw;
  value = clean(value);
  if (formula?.text) return `=${clean(formula.text)}` + (value ? ` => ${value}` : "");
  return value;
}

export function parseXlsx(file: string): ParsedDocument {
  const segments: Segment[] = [];
  const warnings = ["XLSX values are extracted without display formatting; inspect date/time and formatting-dependent evidence in a spreadsheet application"];
  const files = officeArchive(file, "XLSX"), names = new Set(Object.keys(files));
  if (!names.has("xl/workbook.xml") || !names.has("xl/_rels/workbook.xml.rels")) throw new ReviewError("XLSX is missing workbook metadata");
  const shared = names.has("xl/sharedStrings.xml") ? xml(files, "xl/sharedStrings.xml", "XLSX").findall(`${SHEET_NS}si`).map(xlsxText) : [];
  const targets = new Map<string, string>();
  for (const item of xml(files, "xl/_rels/workbook.xml.rels", "XLSX").findall(`${PACKAGE_REL_NS}Relationship`))
    if (item.get("Id") && item.get("Target")) targets.set(item.get("Id")!, xlsxTarget(item.get("Target")!));
  const sheets = xml(files, "xl/workbook.xml", "XLSX").find(`${SHEET_NS}sheets`);
  if (!sheets) throw new ReviewError("XLSX workbook contains no sheets");
  sheets.findall(`${SHEET_NS}sheet`).forEach((sheet, s) => {
    const name = cpSlice(clean(sheet.get("name", `Sheet ${s + 1}`)!), 0, 160);
    if (sheet.get("state", "visible") !== "visible") warnings.push(`worksheet ${pyRepr(name)} is hidden and requires human inspection`);
    const target = targets.get(sheet.get(`${OFFICE_REL_NS}id`, "")!);
    if (!target || !names.has(target)) { warnings.push(`worksheet ${pyRepr(name)} could not be extracted`); return; }
    const data = xml(files, target, "XLSX").find(`${SHEET_NS}sheetData`);
    if (!data) return;
    data.findall(`${SHEET_NS}row`).forEach((row, r) => {
      const number = row.get("r", String(r + 1)), values: string[] = [];
      row.findall(`${SHEET_NS}c`).forEach((cell, c) => {
        const value = xlsxCellValue(cell, shared);
        if (value) values.push(`${cell.get("r", `column-${c + 1}`)}=${value}`);
      });
      if (values.length) segments.push(segment(segments.length + 1, `sheet:${name}/row:${number}`, values.join(" | "), "spreadsheet_row"));
    });
  });
  if ([...names].some(n => n.startsWith("xl/media/") || n.startsWith("xl/charts/"))) warnings.push("XLSX contains images or charts that require human inspection");
  if ([...names].some(n => n.startsWith("xl/externalLinks/"))) warnings.push("XLSX contains external links that require human inspection");
  if (!segments.length) warnings.push("XLSX contains no extractable cell values");
  return { format: "xlsx", segments, warnings, page_count: null };
}

export function parseMarkdown(file: string): ParsedDocument {
  const text = readUtf8(file, "Markdown input must be UTF-8");
  const lines = splitlines(text.replace(/\r\n/g, "\n").replace(/\r/g, "\n"));
  const segments: Segment[] = [];
  let heading = "Document", buffer: string[] = [], note: string | null = null, startLine = 1;
  const flush = (endLine: number) => {
    const value = clean(buffer.join("\n"));
    if (value && note !== null) segments.push(segment(segments.length + 1, `footnote:${note}`, value, "footnote"));
    else if (value) {
      const kind = buffer.filter(l => strip(l)).every(l => l.includes("|")) ? "table" : "paragraph";
      segments.push(segment(segments.length + 1, `heading:${heading}/lines:${startLine}-${endLine}`, value, kind));
    }
    buffer = []; note = null;
  };
  lines.forEach((line, i) => {
    const number = i + 1, match = MARKDOWN_HEADING.match(line), definition = MARKDOWN_NOTE.match(line);
    if (match) {
      flush(number - 1);
      heading = cpSlice(strip(match.group(1)!), 0, 160);
      segments.push(segment(segments.length + 1, `heading:${heading}/line:${number}`, heading, "heading"));
      startLine = number + 1;
    } else if (definition) {
      flush(number - 1);
      note = definition.group(1); buffer = [definition.group(2)!]; startLine = number;
    } else if (!strip(line)) {
      // A note continues after a blank line only with an indented paragraph.
      const following = number < lines.length ? lines[number] : "";
      if (note !== null && buffer.length && re.match("^(?: {4}|\\t)\\S", following)) { buffer.push(""); return; }
      flush(number - 1); startLine = number + 1;
    } else {
      if (!buffer.length) startLine = number;
      buffer.push(note !== null ? strip(line) : line);
    }
  });
  flush(lines.length);
  const warnings = segments.length ? [] : ["Markdown contains no extractable text"];
  if (re.search("!\\[[^\\]]*\\]\\([^)]+\\)", text)) warnings.push("Markdown references images that require human inspection");
  return { format: "markdown", segments, warnings, page_count: null };
}

export function parseText(file: string): ParsedDocument {
  const text = readUtf8(file, "text input must be UTF-8");
  const lines = splitlines(text.replace(/\r\n/g, "\n").replace(/\r/g, "\n"));
  const segments: Segment[] = [];
  let buffer: string[] = [], startLine = 1;
  [...lines, ""].forEach((line, i) => {
    const number = i + 1;
    if (strip(line)) { if (!buffer.length) startLine = number; buffer.push(line); }
    else if (buffer.length) {
      const value = clean(buffer.join("\n"));
      if (value) segments.push(segment(segments.length + 1, `lines:${startLine}-${number - 1}`, value));
      buffer = [];
    }
  });
  return { format: "text", segments, warnings: segments.length ? [] : ["text contains no paragraphs"], page_count: null };
}

/** parse_document; PDF is read asynchronously (pdf.js), so every format answers a Promise. */
export async function parseDocument(file: string): Promise<ParsedDocument> {
  const suffix = path.extname(file).toLowerCase();
  if (!SUPPORTED_EXTENSIONS.has(suffix)) throw new ReviewError(`unsupported file format: ${suffix || "(none)"}`);
  if (suffix === ".pdf") return parsePdf(file);
  if (suffix === ".docx") return parseDocx(file);
  if (suffix === ".xlsx") return parseXlsx(file);
  if (suffix === ".txt") return parseText(file);
  return parseMarkdown(file);
}

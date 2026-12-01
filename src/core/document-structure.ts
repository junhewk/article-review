/**
 * Where a document's parts are: headings, the abstract, the body, notes, the bibliography and page
 * furniture. Every module reads this one structure (articlereviewer's own; the Python core found
 * parts by their labels alone). It is decided from what each format gives and from the text's
 * form, with the usual labels as one signal among several, and the agent can correct it.
 *
 * - Headings: a format's own (heading styles, Markdown, PDF typography: `heading` blocks); a block
 *   that is exactly a usual section label ("Introduction", "참고문헌", "7. References"); or a short
 *   line by its form: no closing punctuation, set in capitals or numbered ("1.", "2.3", "IV.",
 *   "Ⅱ.", "제2장", "가.", "1)"), not a table or figure caption, and followed by a block that does not
 *   open in lower case.
 * - Abstract: from an abstract label (a heading, or a block opening "Abstract:") to the next
 *   heading of any kind, except a structured abstract's own parts ("Background", "Methods") that
 *   only a label or the form marks. If no heading ends it within ABSTRACT_MAX characters, it is
 *   body again and a warning says so. Without a label there is no abstract; nothing is guessed.
 * - Bibliography: from a bibliography label (a heading of its own) on; a numbered line in it is
 *   an entry, not a heading; a heading inside it is still bibliography when entries follow it, and
 *   an appendix heading ends it. Without a label,
 *   the run of entries at the end of the text (or just before an appendix), found by their form:
 *   blocks dense in years and publication details (volume and pages, a DOI, a named press; or two
 *   weaker signs such as "journal" and "university"),
 *   at least five entries, with no more than two other blocks in a row among them.
 * - Notes: footnote and endnote blocks (DOCX, HWP, HWPX, DOC, and PDF notes found by layout), and
 *   a section under a notes label ("Notes", "주") up to the next heading.
 * - Excluded: PDF page furniture, and whatever the agent excludes.
 *
 * Corrections are applied last, in order; each sets a section or the heading mark on a range.
 */
import { casefold, cpLength, strip } from "./compat/text.ts";

type Obj = Record<string, any>;
export const STRUCTURE_VERSION = "document-structure-1";
export const SECTIONS = ["abstract", "body", "notes", "references", "excluded"] as const;
export type Section = (typeof SECTIONS)[number];
/** native: the format's own mark; layout: PDF typography or position; label: a usual section name; form: the text's shape; content: what the blocks hold; agent: a correction. */
export type Basis = "native" | "layout" | "label" | "form" | "content" | "agent";
export type BlockRole = { segmentId: string; section: Section; sectionBasis: Basis | null; heading: Basis | null };
export type Correction = { from: string; to: string; section?: Section; heading?: boolean };
export type Structure = { version: string; roles: BlockRole[]; warnings: string[]; corrections: Correction[] };
export const ABSTRACT_MAX = 6000;

const NUMBERING = /^(?:(?:\d+(?:\.\d+)*|[ivxlcdm]+|[a-z])[.)]\s+|\d+(?:\.\d+)*\s+|[ⅰ-ⅻⅠ-Ⅻ]+\.?\s*|제\s*\d+\s*[장절]\s*)/i;
/** A block's text as a heading label: case folded, numbering and closing punctuation removed. */
export function headingLabel(text: string): string {
  const label = strip(casefold(strip(text)), ":：. ");
  return strip(label.replace(NUMBERING, ""), ":：. ");
}
export const ABSTRACT_LABELS = new Set(["abstract", "초록", "국문초록", "국문 초록", "영문초록", "영문 초록", "요약", "논문요약", "논문 요약"]);
export const REFERENCE_LABELS = new Set(["references", "reference", "bibliography", "literature cited", "works cited", "cited literature",
  "references and notes", "notes and references", "참고문헌", "참고 문헌", "인용문헌", "인용 문헌"]);
/** A notes section written as paragraphs: notes, not a bibliography (the reference check reads it as body, as Python did). */
export const NOTE_LABELS = new Set(["notes", "endnotes", "note", "주", "미주"]);
const SECTION_LABELS = new Set(["introduction", "background", "methods", "method", "materials and methods", "methodology", "results",
  "discussion", "conclusion", "conclusions", "limitations", "acknowledgements", "acknowledgments", "funding", "conflict of interest",
  "conflicts of interest", "declarations", "keywords", "appendix", "appendices", "supplementary material", "supplementary materials", "서론", "머리말", "들어가며", "들어가는 말", "본론", "결론", "맺음말", "나가며",
  "나가는 말", "연구방법", "연구 방법", "연구결과", "연구 결과", "결과", "고찰", "논의", "감사의 글", "부록"]);
/** A structured abstract's own parts: inside an abstract they end it only as a format's heading. */
const ABSTRACT_PARTS = new Set(["background", "context", "objective", "objectives", "aim", "aims", "purpose", "methods", "method",
  "design", "setting", "participants", "results", "findings", "conclusion", "conclusions", "interpretation", "배경", "목적", "연구목적",
  "연구 목적", "방법", "연구방법", "연구 방법", "결과", "연구결과", "연구 결과", "결론"]);
const APPENDIX = /^(?:appendix|appendices|supplement|부록)/;
const INLINE_ABSTRACT = (text: string) => /^(?:abstract|초록|국문\s*초록|요약)\s*[:：.—–-]\s*\S/iu.test(text) || /^ABSTRACT\s+\p{Lu}/u.test(text);
const NUMBERED_HEADING = /^(?:\d+(?:\.\d+)*\.\s*|\d+(?:\.\d+)+\s+|\d+\s+(?=\p{Lu}|[가-힣])|[IVXLC]+\.\s*|[A-Z]\.\s+|[Ⅰ-Ⅻ]+\.?\s*|제\s*\d+\s*[장절]\s*|[가-하]\.\s*|\d+\)\s*|\(\d+\)\s*)\S/u;
const CAPTION = /^(?:table|figure|fig\.?|tab\.?|표|그림)\s*[\dIVX]/i;
const PROSE_KINDS = new Set(["paragraph", "page_block"]);
const DATA_KINDS = new Set(["table", "table_row", "spreadsheet_row", "image"]);

const firstSign = (text: string) => [...text].find(c => /[\p{L}\p{N}]/u.test(c));
const opensLower = (text: string | undefined) => { const c = text && firstSign(text); return !!c && /\p{Ll}/u.test(c); };

/** A short line that reads as a heading by its form alone. */
export function formHeading(text: string, next: string | undefined): boolean {
  const t = strip(text);
  if (!t || next === undefined || cpLength(t) > 120 || /[\r\n]/.test(t) || /[.,;:]$/.test(t) || CAPTION.test(t) || opensLower(next)) return false;
  const letters = [...t].filter(c => /\p{L}/u.test(c));
  const cased = letters.filter(c => /[\p{Lu}\p{Ll}]/u.test(c));
  const capitals = cased.length >= 3 && cased.every(c => /\p{Lu}/u.test(c));
  return letters.length > 0 && (capitals || NUMBERED_HEADING.test(t)) && !opensLower(t);
}

const YEARS = /(?<!\d)(?:1[5-9]|20)\d{2}[a-z]?(?!\d)/g;
/** Publication details that prose rarely holds: volume and pages, a DOI or URL, a named press, editors, Korean title marks. */
const STRONG = /\d+\s*\(\d+(?:[-–]\d+)?\)|\d+\s*[:：]\s*\d+|\bpp?\.\s*\d|\bvol\.|\bdoi\b|10\.\d{4,9}\/|https?:\/\/|\p{Lu}[\p{L}]*\s+Press\b|\beds?\.|\(ed\.\)|학회지|논문집|출판사|『|「/gu;
/** Words an entry often holds but prose may too. */
const WEAK = /\b(?:journal|proceedings|university|edition|publishers?)(?![\p{L}])|학회|출판|학보|저널/giu;
const count = (pattern: RegExp, text: string) => text.match(pattern)?.length ?? 0;
/** A block that holds bibliography entries: a year and publication details (one strong sign or two weak ones), densely. */
export function referenceLike(text: string): boolean {
  const n = cpLength(text), years = count(YEARS, text), strong = count(STRONG, text), weak = count(WEAK, text);
  return n >= 20 && years >= 1 && (strong >= 1 || weak >= 2) && (years + strong + weak) * 120 >= n;
}

/** The bibliography found by its entries, ending at `end` (an index into `order`): its first index, or -1. */
function entriesBefore(order: number[], end: number, text: (i: number) => string, heading: (i: number) => boolean): number {
  let start = -1, entries = 0, gap = 0;
  for (let k = end; k >= 0; k--) {
    const i = order[k];
    if (heading(i)) break;
    if (referenceLike(text(i))) { start = k; entries += Math.max(1, count(YEARS, text(i))); gap = 0; }
    else if (++gap > 2) break;
  }
  return start >= 0 && entries >= 5 ? start : -1;
}

/** The structure the document's own marks, labels and text give, before any correction. */
export function detectStructure(document: Obj): Structure {
  const segments: Obj[] = document.segments ?? [], pdf = document.format === "pdf", warnings: string[] = [];
  const roles: BlockRole[] = segments.map(s => ({
    segmentId: s.segment_id,
    section: s.kind === "page_furniture" ? "excluded" : s.kind === "footnote" || s.kind === "endnote" ? "notes" : "body",
    sectionBasis: s.kind === "page_furniture" ? "layout" : s.kind === "footnote" || s.kind === "endnote" ? (pdf ? "layout" : "native") : null,
    heading: null,
  }));
  // The running text: everything but notes and furniture, in order.
  const order = roles.map((r, i) => i).filter(i => roles[i].section === "body");
  const text = (i: number) => String(segments[i].text ?? "");
  order.forEach((i, k) => {
    const kind = segments[i].kind, label = headingLabel(text(i));
    if (kind === "heading") roles[i].heading = pdf ? "layout" : "native";
    else if (DATA_KINDS.has(kind)) return;
    else if (ABSTRACT_LABELS.has(label) || REFERENCE_LABELS.has(label) || NOTE_LABELS.has(label) || SECTION_LABELS.has(label)) roles[i].heading = "label";
    else if (PROSE_KINDS.has(kind) && formHeading(text(i), k + 1 < order.length ? text(order[k + 1]) : undefined)) roles[i].heading = "form";
  });
  const heading = (i: number) => roles[i].heading !== null;
  /** A numbered line taken for a heading by its form alone: in a bibliography it is an entry. */
  const entryLine = (i: number) => roles[i].heading === "form" && NUMBERED_HEADING.test(strip(text(i)));
  // Sections, walking the running text.
  let section: Section = "body", basis: Basis | null = null, abstractSeen = false;
  order.forEach((i, k) => {
    const label = headingLabel(text(i));
    if (section === "abstract" && ABSTRACT_PARTS.has(label) && (roles[i].heading === "label" || roles[i].heading === "form")) roles[i].heading = null;
    if ((section === "references" || section === "notes") && entryLine(i)) roles[i].heading = null;
    if (heading(i)) {
      if (ABSTRACT_LABELS.has(label)) { section = "abstract"; basis = "label"; abstractSeen = true; }
      else if (REFERENCE_LABELS.has(label)) { section = "references"; basis = "label"; }
      else if (NOTE_LABELS.has(label)) { section = "notes"; basis = "label"; }
      else if (section === "references" && !APPENDIX.test(label)
        && order.slice(k + 1, k + 4).filter(j => !heading(j) && referenceLike(text(j))).length >= 2) { /* a heading inside the bibliography */ }
      else { section = "body"; basis = null; }
    } else if (section === "body" && !abstractSeen && INLINE_ABSTRACT(text(i))) { section = "abstract"; basis = "label"; abstractSeen = true; }
    roles[i].section = section; roles[i].sectionBasis = basis;
  });
  // An abstract no heading ended is body again.
  for (let k = 0; k < order.length;) {
    if (roles[order[k]].section !== "abstract") { k++; continue; }
    let end = k, size = 0;
    while (end < order.length && roles[order[end]].section === "abstract") size += cpLength(text(order[end++]));
    if (size > ABSTRACT_MAX) {
      for (let j = k; j < end; j++) { roles[order[j]].section = "body"; roles[order[j]].sectionBasis = null; }
      warnings.push(`An abstract label was found at ${segments[order[k]].segment_id} but no heading ended the abstract within ${ABSTRACT_MAX} characters; that text is treated as body.`);
    }
    k = end;
  }
  // Without a bibliography label, the entries at the end of the text, or just before an appendix.
  if (!roles.some(r => r.section === "references")) {
    const prose = order.filter(i => roles[i].section === "body" && !DATA_KINDS.has(segments[i].kind));
    const ends = [prose.length - 1, ...prose.flatMap((i, k) => heading(i) && APPENDIX.test(headingLabel(text(i))) && k > 0 ? [k - 1] : [])];
    for (const end of ends) {
      const start = end >= 0 ? entriesBefore(prose, end, text, i => heading(i) && !entryLine(i)) : -1;
      if (start < 0) continue;
      for (let k = start; k <= end; k++) {
        const role = roles[prose[k]];
        if (entryLine(prose[k])) role.heading = null;
        role.section = "references"; role.sectionBasis = "content";
      }
      warnings.push(`No bibliography label was found; the entries from ${segments[prose[start]].segment_id} on were taken as the bibliography by their form. Check where it starts.`);
      break;
    }
  }
  const notes = roles.filter(r => r.section === "notes" && r.sectionBasis === "layout").length;
  if (notes) warnings.push(`${notes} notes were read from small type at the foot of PDF pages; check them.`);
  return { version: STRUCTURE_VERSION, roles, warnings, corrections: [] };
}

/** Check corrections against the document: known block IDs, a range in reading order, something to set. */
export function correctionProblem(document: Obj, corrections: Correction[]): string | null {
  const index = new Map<string, number>((document.segments ?? []).map((s: Obj, i: number) => [s.segment_id, i]));
  for (const [n, c] of corrections.entries()) {
    if (!index.has(c.from)) return `Correction ${n + 1}: unknown block ${c.from}`;
    if (!index.has(c.to)) return `Correction ${n + 1}: unknown block ${c.to}`;
    if (index.get(c.from)! > index.get(c.to)!) return `Correction ${n + 1}: ${c.from} comes after ${c.to}`;
    if (c.section === undefined && c.heading === undefined) return `Correction ${n + 1}: set a section, the heading mark, or both`;
    if (c.section !== undefined && !SECTIONS.includes(c.section)) return `Correction ${n + 1}: unknown section ${c.section}`;
  }
  return null;
}

/** The detected structure with the corrections applied in order. */
export function documentStructure(document: Obj, corrections: Correction[] = []): Structure {
  const structure = detectStructure(document);
  if (!corrections.length) return structure;
  const index = new Map(structure.roles.map((r, i) => [r.segmentId, i]));
  for (const c of corrections) {
    for (let i = index.get(c.from)!; i <= index.get(c.to)!; i++) {
      const role = structure.roles[i];
      if (c.section !== undefined) { role.section = c.section; role.sectionBasis = "agent"; }
      if (c.heading !== undefined) role.heading = c.heading ? "agent" : null;
    }
  }
  structure.corrections = corrections.map(c => ({ ...c }));
  structure.warnings.push(`The structure carries ${corrections.length} correction${corrections.length === 1 ? "" : "s"} by the agent.`);
  return structure;
}

/** The structure a document carries (attached by the host when it was loaded), or the detected one. */
export function structureOf(document: Obj): Structure {
  const attached = document.structure;
  if (attached?.version === STRUCTURE_VERSION && attached.roles?.length === (document.segments ?? []).length) return attached;
  return detectStructure(document);
}

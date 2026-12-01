/**
 * What a printed page adds around the running text, read from layout and typography. This is
 * articlereviewer's own pass (the Python core had none); the structure pass (pdf-structure.ts)
 * then runs over what is left.
 *
 * - Page furniture: a short box (four to 120 characters) among a page's first two or last two that
 *   recurs there, digits aside, on at least three pages; a box there that opens with such a
 *   recurring text of twelve characters or more; or a bare page number. A box alone on its page is
 *   never furniture. It becomes a
 *   `page_furniture` block, which nothing reviews, and a paragraph broken by a page is joined
 *   across it.
 * - Notes: the run of boxes at the foot of a page set at least half a point smaller than the body,
 *   when one of them opens with a note number. Notes are numbered through the document: a box, or a
 *   sentence inside one, that opens with the next number starts a note; anything else continues the
 *   note before, across pages too. Each note is a `footnote` block `page:N/note:L` without its
 *   number, N being the page where it starts. Detection stops at a bibliography heading, where a
 *   numbered reference list set small would look the same.
 * - Note markers: in the running text, a run of digits set smaller than its line and raised above
 *   its baseline becomes `[^L]` when every number in it names a note found here, as DOCX notes read.
 */
import { casefold, cpLength } from "./compat/text.ts";
import type { PageBox, PdfChar } from "./pdf-layout.ts";
import { joinLines, mode, structurePages, tally, tenths } from "./pdf-structure.ts";
import { headingLabel, REFERENCE_LABELS } from "./document-structure.ts";

export type PdfBlock = { locator: string; kind: string; text: string };
type Info = { page: number; box: PageBox; text: string; size: number | null };
type Note = { label: string; page: number; parts: string[] };

const PAGE_NUMBER = /^(?:[-–—]\s*)?\d{1,4}(?:\s*[-–—])?$|^page\s+\d{1,4}(?:\s+of\s+\d{1,4})?$/i;
/** A note's number: digits followed by a space, a letter, a quote or a bracket ("4R. Dworkin" is note 4). */
const NOTE_START = /^(\d{1,3})(?=[\s\p{L}"'“‘(\[])\s*/u;
const shape = (text: string) => casefold(text).replace(/\d+/g, "#").replace(/\s+/g, " ").trim();

function furniture(pages: Info[][]): Set<Info> {
  const edge = (page: Info[], i: number) => i < 2 || i >= page.length - 2;
  const short = (b: Info) => b.box.lines <= 2 && cpLength(b.text) <= 120 && cpLength(b.text) >= 4;
  const seen = new Map<string, Set<number>>();
  pages.forEach((page, n) => page.forEach((b, i) => {
    if (!edge(page, i) || !short(b)) return;
    const key = shape(b.text), pagesOf = seen.get(key) ?? new Set<number>();
    pagesOf.add(n); seen.set(key, pagesOf);
  }));
  const need = 3, out = new Set<Info>();
  const recurring = [...seen].filter(([key, on]) => on.size >= need && cpLength(key) >= 12).map(([key]) => key);
  pages.forEach(page => page.forEach((b, i) => {
    // A box alone on its page is the page's text, whatever repeats.
    if (!edge(page, i) || page.length < 2) return;
    const key = shape(b.text);
    if (PAGE_NUMBER.test(b.text) || (short(b) && seen.get(key)!.size >= need)) out.add(b);
    // A first page often carries a longer form of the running footer (the publisher's address after its name).
    else if (b.box.lines <= 3 && recurring.some(r => key.startsWith(r))) out.add(b);
  }));
  return out;
}

/** Each page's run of small type at its foot, when it holds a numbered note. */
function noteRuns(pages: Info[][], skip: Set<Info>, body: number): Info[][] {
  let bibliography = false;
  return pages.map(page => {
    const kept = page.filter(b => !skip.has(b));
    if (bibliography) return [];
    if (kept.some(b => REFERENCE_LABELS.has(headingLabel(b.text)))) { bibliography = true; return []; }
    const run: Info[] = [];
    for (let k = kept.length - 1; k >= 0; k--) {
      const size = kept[k].size;
      if (size === null || size > body - 5) break;
      run.unshift(kept[k]);
    }
    return run.length < kept.length && run.some(b => NOTE_START.test(b.text)) ? run : [];
  });
}

function splitNotes(runs: Info[][]): { notes: Note[]; used: Set<Info> } {
  const notes: Note[] = [], used = new Set<Info>();
  let expected: number | null = null;
  for (const b of runs.flat()) {
    let text = b.text;
    const start = NOTE_START.exec(text);
    if (start && (expected === null || Number(start[1]) === expected)) {
      notes.push({ label: start[1], page: b.page, parts: [] });
      expected = Number(start[1]) + 1;
      text = text.slice(start[0].length);
    } else if (!notes.length) continue;
    used.add(b);
    // A later note inside the same box opens after a sentence's end with the next number and a capital.
    for (let inner; (inner = new RegExp(`(?<=[.;:)\\]]\\s)${expected}\\s*(?=["'“‘(\\[]?\\p{Lu})`, "u").exec(text));) {
      notes.at(-1)!.parts.push(text.slice(0, inner.index));
      notes.push({ label: String(expected), page: b.page, parts: [] });
      expected = expected! + 1;
      text = text.slice(inner.index + inner[0].length);
    }
    notes.at(-1)!.parts.push(text);
  }
  return { notes, used };
}

/** The numbers a superscript run names ("3", "1,2", "4–6"), or null when it is not a plain list. */
function numbers(run: string): string[] | null {
  const out: string[] = [];
  for (const part of run.split(",")) {
    const range = /^(\d{1,3})[–-](\d{1,3})$/.exec(part);
    if (range) {
      const [from, to] = [Number(range[1]), Number(range[2])];
      if (to < from || to - from > 20) return null;
      for (let n = from; n <= to; n++) out.push(String(n));
    } else if (/^\d{1,3}$/.test(part)) out.push(String(Number(part)));
    else return null;
  }
  return out;
}

/** A box's raw text with each raised, smaller digit run that names notes written as `[^L]`. */
export function markNotes(box: PageBox, labels: Set<string>): string {
  const chars = box.chars;
  if (!chars?.length || !labels.size) return box.text;
  const lines = new Map<number, PdfChar[]>();
  for (const c of chars) if (c.height !== undefined && c.text.trim()) lines.set(c.line, [...(lines.get(c.line) ?? []), c]);
  const metrics = new Map<number, { height: number; base: number }>();
  for (const [line, cs] of lines) {
    const height = mode(tally(cs.map(c => ({ height: c.height!, font: "" }))), false);
    if (height === null) continue;
    const counts = new Map<number, number>();
    for (const c of cs) if (Math.abs(tenths(c.height!) - height) <= 5) counts.set(tenths(c.y0!), (counts.get(tenths(c.y0!)) ?? 0) + 1);
    const base = mode(counts, true);
    if (base !== null) metrics.set(line, { height: height / 10, base: base / 10 });
  }
  const raised = (c: PdfChar | undefined) => {
    const m = c && metrics.get(c.line);
    return !!m && c!.height !== undefined && c!.height <= 0.85 * m.height && c!.y0! >= m.base + 0.2 * m.height;
  };
  const digit = (c: PdfChar | undefined) => !!c && /^\d$/.test(c.text) && raised(c);
  let out = "";
  for (let i = 0; i < chars.length;) {
    if (!digit(chars[i])) { out += chars[i++].text; continue; }
    let j = i, run = "";
    // Separators belong to the run only between raised digits.
    while (digit(chars[j]) || (/^[,–-]$/.test(chars[j]?.text ?? "") && raised(chars[j]) && digit(chars[j + 1]))) run += chars[j++].text;
    const named = numbers(run);
    out += named && named.every(n => labels.has(n)) ? named.map(n => `[^${n}]`).join("") : run;
    i = j;
  }
  return out;
}

/** Each page's blocks: furniture first and last, running text (marked) in between, then the notes that start there. */
export function pdfBlocks(pages: PageBox[][]): PdfBlock[][] {
  const body = mode(tally(pages.flat().flatMap(b => b.glyphs)), true);
  const info: Info[][] = pages.map((boxes, page) => boxes.map(box => ({ page, box, text: joinLines(box.text), size: mode(tally(box.glyphs), false) })));
  const furnished = furniture(info);
  const { notes, used } = splitNotes(body === null ? [] : noteRuns(info, furnished, body));
  const labels = new Set(notes.map(n => n.label));
  const running = (b: Info) => !furnished.has(b) && !used.has(b);
  const structured = structurePages(info.map(page => page.filter(running).map(b => labels.size ? { ...b.box, text: markNotes(b.box, labels) } : b.box)),
    { typefaces: true });
  return info.map((page, n) => {
    const first = page.findIndex(running);
    const edge = (lead: boolean) => page.filter((b, i) => furnished.has(b) && (first < 0 ? lead : lead ? i < first : i > first))
      .map(b => ({ kind: "page_furniture", text: b.text }));
    let block = 0;
    const numbered = (list: { kind: string; text: string }[]) => list.map(b => ({ locator: `page:${n + 1}/block:${++block}`, ...b }));
    const lead = numbered([...edge(true), ...structured[n]]);
    const own = notes.filter(note => note.page === n).map(note => ({ locator: `page:${n + 1}/note:${note.label}`, kind: "footnote",
      text: joinLines(note.parts.join("\n")) })).filter(note => note.text);
    return [...lead, ...own, ...numbered(edge(false))];
  });
}

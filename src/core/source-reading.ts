/** Broader reading contexts over frozen source blocks, with task-scoped exact-range receipts. */
import { createHash } from "node:crypto";
import { ReviewError } from "./errors.ts";
import { casefold, cpFind, cpLength, cpSlice, strip } from "./compat/text.ts";
import { structureOf } from "./document-structure.ts";

type Document = { sha256: string; segments: Array<{ segment_id: string; locator: string; kind: string; text: string }> };
export type SourceSpan = { blockId: string; start: number; end: number };
export type ReadingGroup = {
  id: string; title: string; section: "abstract" | "body" | "notes" | "references";
  spans: SourceSpan[]; characters: number; headingTitles: string[]; split: boolean;
};
export type SourceSelection = SourceSpan & { selectionId: string; bindingId: string; locator: string; quote: string };
export type SourceReadingState = {
  policy: typeof SOURCE_READING_POLICY; sourceHash: string; taskId: string; selections: SourceSelection[];
};
export type SourcePassage = { spans: Array<SourceSpan & { locator: string; quote: string }>; quote: string; selectionIds: string[] };
export const SOURCE_READING_POLICY = "source-reading-groups-2";
export const SOURCE_READING_LIMITS = {
  targetCharacters: 12000, maxCharacters: 16000, maxSpans: 64, smallTailCharacters: 4000,
  directoryGroups: 40, pageCharacters: 6000, pageSpans: 32, pageBytes: 48000,
} as const;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
type Atom = SourceSpan & { heading?: string };

/**
 * Ordinary headings are soft boundaries; abstract/body/reference regions stay separate. Regions
 * follow the document structure (document-structure.ts); notes, which a PDF places between pages,
 * are one region after the rest, and page furniture is not read.
 */
export function sourceReadingGroups(input: Record<string, any>): ReadingGroup[] {
  const document = input as Document;
  const roles = structureOf(document).roles;
  const regions: Array<{ section: ReadingGroup["section"]; atoms: Atom[] }> = [];
  const ordered = [...document.segments.entries()].filter(([i]) => roles[i].section !== "notes" && roles[i].section !== "excluded")
    .concat([...document.segments.entries()].filter(([i]) => roles[i].section === "notes"));
  for (const [i, block] of ordered) {
    const heading = roles[i].heading !== null, section = roles[i].section as ReadingGroup["section"];
    if (!regions.length || regions.at(-1)!.section !== section) regions.push({ section, atoms: [] });
    const atoms = regions.at(-1)!.atoms, length = cpLength(block.text);
    if (length) atoms.push({ blockId: block.segment_id, start: 0, end: length, ...(heading ? { heading: block.text } : {}) });
  }
  const groups: ReadingGroup[] = [];
  for (const region of regions) {
    const runs = new Map<string, { id: number; title?: string }>();
    let run = 0, runTitle: string | undefined;
    for (const atom of region.atoms) {
      if (atom.heading) { run++; runTitle = atom.heading; }
      runs.set(atom.blockId, { id: run, title: runTitle });
    }
    const packed: Atom[][] = [];
    for (let from = 0, offset = region.atoms[0]?.start ?? 0; from < region.atoms.length;) {
      const candidates: Atom[] = [];
      let size = 0, targetEnd = 0, headingEnd = 0;
      for (let index = from; index < region.atoms.length && candidates.length < SOURCE_READING_LIMITS.maxSpans; index++) {
        const atom = region.atoms[index], start = index === from ? offset : atom.start;
        if (atom.heading && start === atom.start && size >= SOURCE_READING_LIMITS.targetCharacters) headingEnd = candidates.length;
        const end = Math.min(atom.end, start + SOURCE_READING_LIMITS.maxCharacters - size);
        if (end === start) break;
        candidates.push({ blockId: atom.blockId, start, end, ...(start === atom.start && atom.heading ? { heading: atom.heading } : {}) });
        size += end - start;
        if (size <= SOURCE_READING_LIMITS.targetCharacters && end === atom.end) targetEnd = candidates.length;
        if (end < atom.end || size === SOURCE_READING_LIMITS.maxCharacters) break;
      }
      let chosen = headingEnd || targetEnd || candidates.length;
      // Keep a leading title with prose even when the next paragraph needs a bounded slice.
      if (candidates.slice(0, chosen).every(atom => atom.heading) && chosen < candidates.length) chosen = candidates.length;
      if (!chosen) throw new ReviewError("A source range exceeds the reading group bound");
      const selected = candidates.slice(0, chosen), last = selected.at(-1)!;
      packed.push(selected);
      from += chosen - 1;
      if (last.end === region.atoms[from].end) { from++; offset = region.atoms[from]?.start ?? 0; }
      else offset = last.end;
    }
    if (packed.length > 1) {
      const tail = packed.at(-1)!, prior = packed.at(-2)!;
      const size = (atoms: Atom[]) => atoms.reduce((n, span) => n + span.end - span.start, 0);
      if (size(tail) < SOURCE_READING_LIMITS.smallTailCharacters && prior.length + tail.length <= SOURCE_READING_LIMITS.maxSpans
        && size(prior) + size(tail) <= SOURCE_READING_LIMITS.maxCharacters) {
        prior.push(...tail); packed.pop();
      }
    }
    const runGroups = new Map<number, number>();
    for (const atoms of packed) for (const run of new Set(atoms.map(atom => runs.get(atom.blockId)!.id)))
      runGroups.set(run, (runGroups.get(run) ?? 0) + 1);
    for (const atoms of packed) {
      const spans = atoms.map(({ blockId, start, end }) => ({ blockId, start, end }));
      const headingTitles = atoms.flatMap(atom => atom.heading ? [atom.heading] : []);
      const firstTitle = runs.get(atoms[0].blockId)!.title ?? headingTitles[0];
      const title = firstTitle ? cpSlice(firstTitle, 0, 160) : `Reading group ${groups.length + 1}`;
      groups.push({ id: `reading-${digest([SOURCE_READING_POLICY, document.sha256, region.section, spans]).slice(0, 24)}`,
        title, section: region.section, spans, characters: spans.reduce((n, span) => n + span.end - span.start, 0), headingTitles,
        split: atoms.some(atom => runGroups.get(runs.get(atom.blockId)!.id)! > 1) });
    }
  }
  return groups;
}

/** Compact navigation only: no full-source text or reading credit in this directory. */
export function readingDirectory(input: Record<string, any>, after?: string | null) {
  const document = input as Document;
  const groups = sourceReadingGroups(document);
  const offset = after == null ? 0 : groups.findIndex(group => group.id === after) + 1;
  if (after != null && offset === 0) throw new ReviewError("Unknown reading directory cursor");
  const page = groups.slice(offset, offset + SOURCE_READING_LIMITS.directoryGroups);
  return { policy: SOURCE_READING_POLICY, groups: page.map(({ spans, headingTitles, ...group }) => ({ ...group,
    spanCount: spans.length, firstBlockId: spans[0].blockId, lastBlockId: spans.at(-1)!.blockId,
    headingTitles: headingTitles.slice(0, 8).map(title => cpSlice(title, 0, 80)), headingCount: headingTitles.length })),
    total: groups.length, nextCursor: offset + page.length < groups.length ? page.at(-1)!.id : null, readCredit: false };
}

export function startSourceReading(input: Record<string, any>, taskId: string): SourceReadingState {
  const document = input as Document;
  if (typeof taskId !== "string" || !taskId.trim() || cpLength(taskId) > 120) throw new ReviewError("A reading task ID is required");
  return { policy: SOURCE_READING_POLICY, sourceHash: document.sha256, taskId, selections: [] };
}
function valid(document: Document, state: SourceReadingState) {
  if (state.policy !== SOURCE_READING_POLICY || state.sourceHash !== document.sha256 || !state.taskId || !Array.isArray(state.selections))
    throw new ReviewError("Source reading task or source changed");
}
const publicSelection = ({ bindingId: _bindingId, ...selection }: SourceSelection) => selection;
function cursor(document: Document, state: SourceReadingState, group: ReadingGroup, span: number, offset: number) {
  return `${span}.${offset}.${digest([document.sha256, state.taskId, group.id, span, offset]).slice(0, 20)}`;
}

/** One exact bounded delivery. Reopening the same range reuses its short task-local selector. */
export function readSourceGroup(source: Record<string, any>, state: SourceReadingState, input: { groupId: string; after?: string | null }) {
  const document = source as Document;
  valid(document, state);
  const group = sourceReadingGroups(document).find(group => group.id === input.groupId);
  if (!group) throw new ReviewError("Choose a known reading group");
  let index = 0, offset = group.spans[0].start;
  if (input.after != null) {
    const match = /^(\d+)\.(\d+)\.([a-f0-9]{20})$/.exec(input.after);
    if (!match) throw new ReviewError("Unknown source reading cursor");
    index = Number(match[1]); offset = Number(match[2]);
    const span = group.spans[index];
    if (!span || offset < span.start || offset >= span.end || input.after !== cursor(document, state, group, index, offset))
      throw new ReviewError("Source reading cursor belongs to another range or task");
  }
  const next = structuredClone(state), byId = new Map(document.segments.map(block => [block.segment_id, block]));
  const selections: ReturnType<typeof publicSelection>[] = [];
  let characters = 0;
  const response = (spanIndex: number, nextOffset: number) => ({ groupId: group.id, selections,
    nextCursor: spanIndex < group.spans.length ? cursor(document, state, group, spanIndex, nextOffset) : null,
    complete: spanIndex === group.spans.length, readCredit: true });
  while (index < group.spans.length && selections.length < SOURCE_READING_LIMITS.pageSpans && characters < SOURCE_READING_LIMITS.pageCharacters) {
    const span = group.spans[index], block = byId.get(span.blockId)!;
    let end = Math.min(span.end, offset + SOURCE_READING_LIMITS.pageCharacters - characters);
    const make = (end: number): SourceSelection => {
      const bindingId = digest([SOURCE_READING_POLICY, document.sha256, state.taskId, span.blockId, offset, end]);
      return next.selections.find(selection => selection.bindingId === bindingId) ?? {
        selectionId: `s${next.selections.length + 1}`, bindingId, blockId: span.blockId, start: offset, end,
        locator: block.locator, quote: cpSlice(block.text, offset, end) };
    };
    const fits = (end: number) => {
      const selection = publicSelection(make(end)); selections.push(selection);
      const followingIndex = end === span.end ? index + 1 : index;
      const followingOffset = followingIndex === index ? end : group.spans[followingIndex]?.start ?? 0;
      const bytes = Buffer.byteLength(JSON.stringify(response(followingIndex, followingOffset)), "utf8");
      selections.pop(); return bytes <= SOURCE_READING_LIMITS.pageBytes;
    };
    if (!fits(end)) {
      let low = offset, high = end;
      while (low < high) { const mid = Math.ceil((low + high) / 2); if (fits(mid)) low = mid; else high = mid - 1; }
      end = low;
    }
    if (end === offset) break;
    const selection = make(end);
    if (!next.selections.some(prior => prior.bindingId === selection.bindingId)) next.selections.push(selection);
    selections.push(publicSelection(selection)); characters += end - offset; offset = end;
    if (offset === span.end) { index++; offset = group.spans[index]?.start ?? 0; }
    if (Buffer.byteLength(JSON.stringify(response(index, offset)), "utf8") >= SOURCE_READING_LIMITS.pageBytes) break;
  }
  if (!selections.length) throw new ReviewError("Source reading metadata exceeds the delivery bound");
  return { state: next, result: response(index, offset) };
}

/** Resolve only task-issued selectors; source text and range are always supplied by the core. */
export function resolveSourceSelections(source: Record<string, any>, state: SourceReadingState, ids: string[]): SourceSelection[] {
  const document = source as Document;
  valid(document, state);
  if (!Array.isArray(ids) || new Set(ids).size !== ids.length) throw new ReviewError("Choose unique selectors actually issued in this task");
  const blocks = new Map(document.segments.map(block => [block.segment_id, block]));
  return ids.map(id => {
    const selection = state.selections.find(selection => selection.selectionId === id), block = selection && blocks.get(selection.blockId);
    if (!selection || !block || !Number.isInteger(selection.start) || !Number.isInteger(selection.end) || selection.start < 0
      || selection.end <= selection.start || selection.end > cpLength(block.text)
      || selection.quote !== cpSlice(block.text, selection.start, selection.end)
      || selection.bindingId !== digest([SOURCE_READING_POLICY, document.sha256, state.taskId, selection.blockId, selection.start, selection.end]))
      throw new ReviewError("Select source ranges actually delivered in this task");
    return structuredClone(selection);
  });
}

/** Preserve gaps: a passage joins ranges only within a block or across complete adjacent edges. */
export function contiguousSourcePassages(source: Record<string, any>, selections: SourceSelection[]): SourcePassage[] {
  const document = source as Document;
  const positions = new Map(document.segments.map((block, index) => [block.segment_id, index]));
  const sorted = [...selections].sort((a, b) => (positions.get(a.blockId) ?? Infinity) - (positions.get(b.blockId) ?? Infinity)
    || a.start - b.start || a.end - b.end);
  const passages: SourcePassage[] = [];
  for (const selection of sorted) {
    const index = positions.get(selection.blockId), block = index == null ? undefined : document.segments[index];
    if (!block || !Number.isInteger(selection.start) || !Number.isInteger(selection.end) || selection.start < 0
      || selection.end <= selection.start || selection.end > cpLength(block.text)
      || selection.quote !== cpSlice(block.text, selection.start, selection.end)) throw new ReviewError("Passage range differs from its source");
    const prior = passages.at(-1), last = prior?.spans.at(-1);
    const same = last?.blockId === selection.blockId && selection.start <= last.end;
    const adjacent = last && positions.get(last.blockId)! + 1 === index && selection.start === 0
      && last.end === cpLength(document.segments[positions.get(last.blockId)!].text);
    if (prior && last && (same || adjacent)) {
      if (same) { last.end = Math.max(last.end, selection.end); last.quote = cpSlice(block.text, last.start, last.end); }
      else prior.spans.push({ blockId: selection.blockId, start: selection.start, end: selection.end, locator: block.locator, quote: selection.quote });
      if (!prior.selectionIds.includes(selection.selectionId)) prior.selectionIds.push(selection.selectionId);
      prior.quote = prior.spans.map(span => span.quote).join("\n\n");
    } else passages.push({ spans: [{ blockId: selection.blockId, start: selection.start, end: selection.end, locator: block.locator, quote: selection.quote }],
      quote: selection.quote, selectionIds: [selection.selectionId] });
  }
  return passages;
}

export const methods = {
  source_reading_groups: { params: ["document"], run: (kw: Record<string, any>) => sourceReadingGroups(kw.document) },
};

/** Quotations a record carries must be exact ranges of the original blocks, within bounds. */
export function validateArgumentEvidence(document: Record<string, any>, quotes: Record<string, any>[]): void {
  if (!Array.isArray(quotes) || quotes.length > 64) throw new ReviewError("Choose bounded source evidence");
  const blocks = new Map((document as Document).segments.map((b) => [b.segment_id, b]));
  let characters = 0;
  for (const q of quotes) {
    const block = blocks.get(q.blockId) as Document["segments"][number] | undefined;
    if (!block || typeof q.quote !== "string" || !q.quote.length) throw new ReviewError("Evidence must match the original source");
    let start = q.start ?? q.span?.start, end = q.end ?? q.span?.end;
    if (start === undefined && end === undefined) {
      start = cpFind(block.text, q.quote); end = start + cpLength(q.quote);
      if (start < 0 || cpFind(block.text, q.quote, start + 1) >= 0)
        throw new ReviewError("Choose an exact source range for repeated quotation text");
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start
      || end > cpLength(block.text) || cpSlice(block.text, start, end) !== q.quote)
      throw new ReviewError("Evidence range must match the original source");
    if (q.highlight !== undefined && (typeof q.highlight === "string"
      ? !q.highlight.length || !q.quote.includes(q.highlight)
      : !q.highlight || !Number.isSafeInteger(q.highlight.start)
        || !Number.isSafeInteger(q.highlight.end) || q.highlight.start < start
        || q.highlight.end > end || q.highlight.end <= q.highlight.start))
      throw new ReviewError("A highlight must be inside its primary source passage");
    characters += cpLength(q.quote);
  }
  if (characters > 32000) throw new ReviewError("Choose at most 32,000 source characters for one record");
}

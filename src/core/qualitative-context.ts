/** Source-only memory between fresh section sessions, never a second appraisal. */
import { cpLength, cpSlice } from "./compat/text.ts";

type Obj = Record<string, any>;
export const QUALITATIVE_GAP_CORRECTION = "qualitative-context-gap-correction-1";
export const QUALITATIVE_CONTEXT = {
  version: "qualitative-source-context-1", maxCharacters: 6000, maxPassages: 12,
} as const;

/** Only completed, same-job reconstructions with matching original read receipts qualify.
 * Fact summaries, judgments, search previews and previous handles are never transferred.
 * This profile keeps earlier source ranges first; omissions are explicit, not absence evidence. */
export function qualitativeContext(document: Obj, attempts: Obj[], jobId: string, unit: Obj): Obj {
  return reconstructedSourceContext(document, attempts, jobId, unit, QUALITATIVE_CONTEXT);
}

/** Shared receipt-bound range collector; each caller freezes its own versioned policy. */
export function reconstructedSourceContext(document: Obj, attempts: Obj[], jobId: string, unit: Obj,
  policy: {version: string; maxCharacters: number; maxPassages: number}, nearestAssignedFirst = false): Obj {
  const blocks = new Map<string, Obj>(document.segments.map((b: Obj) => [b.segment_id, b]));
  const ranges: Obj[] = [];
  for (const a of attempts) {
    if (a.jobId !== jobId || a.mode !== "scan" || a.status !== "complete") continue;
    for (const f of a.reconstruction?.facts ?? []) for (const q of f.evidence ?? []) {
      const b = blocks.get(q.blockId);
      if (!b || !Number.isInteger(q.start) || !Number.isInteger(q.end) || q.start < 0
        || q.end <= q.start || q.end > cpLength(b.text)
        || q.quote !== cpSlice(b.text, q.start, q.end)
        || !a.read.some((r: Obj) => r.selectionId === q.selectionId && r.blockId === q.blockId
          && r.start === q.start && r.end === q.end && r.quote === q.quote)) continue;
      // Subtract assigned text: context cannot create a new discovery target.
      let pieces = [{blockId: q.blockId, start: q.start, end: q.end}];
      for (const s of unit.spans) if (s.blockId === q.blockId) pieces = pieces.flatMap(r =>
        s.end <= r.start || s.start >= r.end ? [r] : [
          ...(s.start > r.start ? [{...r, end: s.start}] : []),
          ...(s.end < r.end ? [{...r, start: s.end}] : []),
        ]);
      ranges.push(...pieces);
    }
  }
  const order = new Map(document.segments.map((b: Obj, i: number) => [b.segment_id, i]));
  ranges.sort((a, b) => Number(order.get(a.blockId)) - Number(order.get(b.blockId)) || a.start - b.start || a.end - b.end);
  const merged: Obj[] = [];
  for (const r of ranges) {
    const last = merged.at(-1);
    if (last && last.blockId === r.blockId && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({...r});
  }
  if (nearestAssignedFirst && unit.spans.length) {
    const assigned = unit.spans.map((s: Obj) => Number(order.get(s.blockId)));
    const distance = (r: Obj) => Math.min(...assigned.map((i: number) => Math.abs(Number(order.get(r.blockId)) - i)));
    // Source position only, never summaries/roles, verdicts, questions or a target key. A
    // repeated context quote cannot become higher priority merely by being read again.
    merged.sort((a, b) => distance(a) - distance(b) || Number(order.get(a.blockId)) - Number(order.get(b.blockId)) || a.start - b.start);
  }
  const spans: Obj[] = [], omitted: Obj[] = [];
  let characters = 0;
  for (const r of merged) {
    const room = policy.maxCharacters - characters;
    if (spans.length >= policy.maxPassages || room <= 0) { omitted.push(r); continue; }
    const end = Math.min(r.end, r.start + room);
    spans.push({...r, end}); characters += end - r.start;
    if (end < r.end) omitted.push({...r, start: end});
  }
  return {policy: {...policy}, spans, characters, omitted,
    limits: "Bounded original-source context from earlier completed reconstructions, not their summaries or judgments. Not exhaustive; omissions are not absence evidence. New reading credit is issued only when read_segment delivers these quotes in this task."};
}

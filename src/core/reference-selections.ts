/**
 * core/src/crp_core/reference_selections.py: host-owned exact evidence units. Structural
 * selection, never a semantic audit. Offsets are code points into the frozen original block.
 */
import { ReviewError } from "./errors.ts";
import { cpLength, cpSlice, strip } from "./compat/text.ts";
import { hash } from "./reference-review.ts";
import { dget, iter, need, pySet, same, contains } from "./python-values.ts";

type Obj = Record<string, any>;
export type Unit = { selectionId: string; kind: string; start: number; end: number };

export const VERSION = "reference-evidence-selection-2";
/** Model input only. Persisted evidence still uses VERSION's full task/source-bound receipts. */
export const INPUT_POLICY = "task-local-evidence-selectors-1";
export const INPUT_INSTRUCTION = "Source evidenceOptions contain short task-local selectionId values (ev.source.block.unit). "
  + "Copy an offered selector exactly; do not count positions, compute a receipt hash or reuse selectors from another task. "
  + "The core accepts only current-assessor reads and saves the original exact, task/source-bound receipt. "
  + "These selectors are local addresses, not portable evidence identities or semantic proof. Manuscript-context IDs remain separate.";
export const MAX_LINES = 256;

export function validateInputPolicy(job: Obj, artifact?: Obj): void {
  if (job.evidenceInputPolicy !== undefined && job.evidenceInputPolicy !== INPUT_POLICY)
    throw new ReviewError("Unknown reference evidence input policy");
  if (artifact && artifact.evidenceInputPolicy !== job.evidenceInputPolicy)
    throw new ReviewError("Reference evidence input policy changed");
}

const BREAK = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/g;
/** str.splitlines(keepends=True) */
export function splitlinesKeepends(text: string): string[] {
  const parts: string[] = [];
  let last = 0;
  for (const m of text.matchAll(BREAK)) { parts.push(text.slice(last, m.index! + m[0].length)); last = m.index! + m[0].length; }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/**
 * Whole block plus separate physical lines; no sentence/meaning inference. The model chooses an
 * issued ID, never counts offsets or rewrites a quotation.
 */
export function options(artifact: Obj, source: Obj, block: Obj): [Unit[], boolean] {
  const text = need(block, "text");
  if (typeof text !== "string") throw new TypeError("object has no attribute 'strip'");
  const unit = (start: number, end: number, kind: string): Unit => {
    const sid = "sel-" + hash([VERSION, need(artifact, "jobId"), need(artifact, "linkId"), need(artifact, "sourceHash"),
      dget(source, "referenceId"), need(source, "id"), need(block, "id"), start, end]).slice(0, 24);
    return { selectionId: sid, kind, start, end };
  };
  const units = strip(text) ? [unit(0, cpLength(text), "block")] : [];
  const lines: [number, number][] = [];
  let offset = 0;
  for (const part of splitlinesKeepends(text)) {
    const content = part.replace(/(?:\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029])$/, "");
    if (strip(content)) lines.push([offset, offset + cpLength(content)]);
    offset += cpLength(part);
  }
  if (lines.length > 1) units.push(...lines.slice(0, MAX_LINES).map(([start, end]) => unit(start, end, "line")));
  return [units, lines.length > MAX_LINES];
}

export function readBlock(artifact: Obj, source: Obj, block: Obj): Obj {
  const [units, truncated] = options(artifact, source, block);
  validateInputPolicy(artifact);
  const local = artifact.evidenceInputPolicy === INPUT_POLICY;
  const sourceIndex = local ? artifact.sources.findIndex((s: Obj) => s.id === source.id && s.referenceId === source.referenceId) : -1;
  const blockIndex = local ? artifact.sources[sourceIndex]?.blocks.findIndex((b: Obj) => b.id === block.id) : -1;
  if (local && (sourceIndex < 0 || blockIndex === undefined || blockIndex < 0))
    throw new ReviewError("Evidence selector needs a frozen source block");
  // Whole-block text is already present. Repeat only line text so IDs can be
  // selected without asking a weak model to count line numbers in a large table.
  return { ...block, evidenceOptions: units.map((u, i) => ({ selectionId: local ? selector(sourceIndex, blockIndex, i) : u.selectionId, kind: u.kind,
    ...(u.kind === "line" ? { quote: cpSlice(block.text, u.start, u.end) } : {}) })), lineOptionsTruncated: truncated };
}

const selector = (source: number, block: number, unit: number) => `ev.${source + 1}.${block + 1}.${unit + 1}`;

/**
 * Translate one offered local address, never guess/repair a hash. Its scope is the locked
 * current artifact, not a model-supplied job/source/receipt. Always resolve the full canonical
 * ID afterwards; saved evidence and its independent provenance checks are unchanged.
 */
export function resolveInputBound(artifact: Obj, selectionId: unknown): [unknown, Obj] {
  validateInputPolicy(artifact);
  if (artifact.evidenceInputPolicy === undefined) return resolveBound(artifact, selectionId);
  const match = typeof selectionId === "string" && /^ev\.([1-9][0-9]*)\.([1-9][0-9]*)\.([1-9][0-9]*)$/.exec(selectionId);
  const positions = match ? match.slice(1).map(n => Number(n) - 1) : [];
  const [s, b, u] = positions;
  const source = positions.length === 3 && positions.every(n => Number.isSafeInteger(n) && n >= 0) ? artifact.sources[s] : null;
  const block = source?.blocks[b];
  if (block && contains(artifact.read, [source.id, block.id])) {
    const unit = options(artifact, source, block)[0][u];
    if (unit && selectionId === selector(s, b, u)) return resolveBound(artifact, unit.selectionId);
  }
  throw new ReviewError("Evidence selector must be offered by a current-task source read");
}

/** Expand only selections from actually read, frozen, correctly bound blocks. */
export function resolve(artifact: Obj, referenceId: unknown, evidence: Obj[]): Obj[] {
  const ids = iter(evidence).map((q: Obj) => need(q, "selectionId"));
  if (pySet(ids).size !== evidence.length) throw new ReviewError("Duplicate evidence selection");
  const wanted = pySet(ids);
  // A Map: keys are issued ids, in the order they are found.
  const found = new Map<unknown, Obj>();
  for (const source of iter(need(artifact, "sources")) as Obj[]) {
    if (!same(need(source, "referenceId"), referenceId)) continue;
    for (const block of iter(need(source, "blocks")) as Obj[]) {
      if (!contains(need(artifact, "read"), [need(source, "id"), need(block, "id")])) continue;
      for (const unit of options(artifact, source, block)[0]) {
        const sid = unit.selectionId;
        if (wanted.has(sid)) {
          found.set(sid, { sourceId: source.id, blockId: block.id, quote: cpSlice(block.text, unit.start, unit.end),
            selectionId: sid, selectionKind: unit.kind, span: { start: unit.start, end: unit.end } });
        }
      }
    }
  }
  if (wanted.size !== found.size || [...wanted.keys()].some(k => !found.has(k))) {
    throw new ReviewError("Evidence selection must belong to this actually read source");
  }
  return evidence.map(q => found.get(q.selectionId)!);
}

/** The issued ID binds its cited reference; the model does not retype it. */
export function resolveBound(artifact: Obj, selectionId: unknown): [unknown, Obj] {
  const matches: [unknown, Obj][] = [];
  for (const rid of pySet(iter(need(artifact, "sources")).map((s: Obj) => need(s, "referenceId"))).values()) {
    try {
      matches.push([rid, resolve(artifact, rid, [{ selectionId }])[0]]);
    } catch (e) {
      if (!(e instanceof ReviewError)) throw e;
    }
  }
  if (matches.length !== 1) throw new ReviewError("Evidence selection must belong to one actually read cited source");
  return matches[0];
}

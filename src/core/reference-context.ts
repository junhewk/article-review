/** Bounded manuscript reading for citation disambiguation, never cited-source support. */
import { ReviewError } from "./errors.ts";
import * as selections from "./reference-selections.ts";
import { blocks } from "./schema.ts";
import { partitionSegments } from "./references.ts";
import { cpLength } from "./compat/text.ts";
import { POLICY as MEANING_POLICY } from "./citation-meaning.ts";
import { structureOf } from "./document-structure.ts";

type Obj = Record<string, any>;
export const VERSION = "citation-manuscript-context-1";
/** New jobs may inspect their bounded context even when the frozen claim is already clear. */
export const READABLE_POLICY = "claim-manuscript-context-2";
export const MAX_CHARACTERS = 16000;
export const MAX_SELECTIONS = 4;
const SOURCE_ID = "citation-manuscript-context";

/** Claim block plus at most two neighbors each way, stopping at native headings. No truncation. */
export function freeze(document: Obj, link: Obj): Obj {
  const rows = blocks(document), anchor = rows.findIndex(b => b.id === link.claim.blockId);
  if (anchor < 0 || !rows[anchor].text.includes(link.claim.quote)) throw new ReviewError("Citation manuscript anchor changed");
  const [body] = partitionSegments(document.segments, structureOf(document));
  const eligible = (b: Obj) => body.some(p => p.locator === b.locator && p.text === b.text);
  const candidates = eligible(rows[anchor]) ? [anchor] : [];
  for (const direction of candidates.length ? [-1, 1] : []) for (let distance = 1; distance <= 2; distance++) {
    const i = anchor + direction * distance, b = rows[i];
    if (!b || b.kind === "heading" || b.section !== rows[anchor].section || !eligible(b)) break;
    candidates.push(i);
  }
  let size = 0;
  const kept: number[] = [], omitted: Obj[] = candidates.length ? [] : [{ blockId: rows[anchor].id, reason: "not_complete_manuscript_body_block" }];
  // Allocate to the claim first, then nearest surrounding blocks, preserving native order in output.
  for (const i of candidates.sort((a, b) => Math.abs(a - anchor) - Math.abs(b - anchor) || a - b)) {
    const n = cpLength(rows[i].text);
    if (size + n > MAX_CHARACTERS) omitted.push({ blockId: rows[i].id, reason: "context_character_limit" });
    else { kept.push(i); size += n; }
  }
  return { version: VERSION, sourceHash: document.sha256, anchor: link.claim.blockId,
    blocks: kept.sort((a, b) => a - b).map(i => rows[i]), omitted,
    maxCharacters: MAX_CHARACTERS, maxNeighborsEachWay: 2, scope: "local_manuscript_context", completeManuscript: false };
}

export function catalog(context: Obj): Obj {
  return { ...context, blocks: context.blocks.map((b: Obj) => ({ id: b.id, locator: b.locator, characters: cpLength(b.text) })),
    readCredit: false, tool: "read_citation_context", instruction: "Read actual manuscript context after freezing the plan. Previews are not evidence. No cited-source support is granted." };
}

function ledger(artifact: Obj): Obj {
  const context = artifact.manuscriptContext;
  if (!context || context.version !== VERSION) throw new ReviewError("Manuscript context contract changed");
  return { jobId: artifact.jobId, linkId: artifact.linkId, sourceHash: context.sourceHash,
    sources: [{ id: SOURCE_ID, referenceId: "manuscript", blocks: context.blocks }],
    read: (artifact.manuscriptContextRead ?? []).map((id: string) => [SOURCE_ID, id]) };
}

export function read(artifact: Obj, ids: string[]): Obj {
  if (!artifact.componentPlan || ![READABLE_POLICY, MEANING_POLICY].includes(artifact.componentUncertaintyPolicy)
    && !artifact.componentPlan.dimensions?.some((d: Obj) => d.status === "uncertain" && d.uncertaintyBasis === "manuscript_ambiguity"))
    throw new ReviewError("Freeze a manuscript-ambiguous component before reading its context");
  const scoped = ledger(artifact), source = scoped.sources[0];
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_SELECTIONS || new Set(ids).size !== ids.length
    || ids.some(id => !source.blocks.some((b: Obj) => b.id === id)))
    throw new ReviewError("Read one to four unique blocks from the frozen manuscript context");
  const selected = ids.map(id => source.blocks.find((b: Obj) => b.id === id));
  artifact.manuscriptContextRead = [...new Set([...(artifact.manuscriptContextRead ?? []), ...ids])];
  return { kind: "manuscript_context", sourceHash: artifact.manuscriptContext.sourceHash,
    blocks: selected.map(b => selections.readBlock(scoped, source, b)), sourceSupportCredit: false };
}

export function resolve(artifact: Obj, evidence: Obj[]): Obj[] {
  if (!Array.isArray(evidence) || evidence.length > MAX_SELECTIONS
    || evidence.some(q => !q || Object.keys(q).length !== 1 || typeof q.selectionId !== "string"))
    throw new ReviewError("Manuscript evidence accepts at most four issued selection IDs only");
  const scoped = ledger(artifact);
  return selections.resolve(scoped, "manuscript", evidence).map(q => ({ ...q,
    locator: scoped.sources[0].blocks.find((b: Obj) => b.id === q.blockId).locator }));
}

export function receipts(artifact: Obj): Obj[] {
  return artifact.manuscriptContext.blocks.filter((b: Obj) => artifact.manuscriptContextRead.includes(b.id))
    .map((b: Obj) => ({ ...b, sourceHash: artifact.manuscriptContext.sourceHash }));
}

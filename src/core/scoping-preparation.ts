/** Structural pre-freeze coverage, not verification of the model's interpretation. */
import {rangeCovered} from "./passage-publication.ts";

export const LEGACY_SCOPING_PREPARATION = "scoping-context-facts-before-freeze-1";
export const SCOPING_PREPARATION = "scoping-context-facts-before-freeze-2";
export const SCOPING_FACT_LIMIT = 24; // Original local-fact capacity + up to twelve context passages.
export const isScopingPreparationPolicy = (p:unknown) => p === SCOPING_PREPARATION || p === LEGACY_SCOPING_PREPARATION;
export const LEGACY_SCOPING_PREPARATION_INSTRUCTION = `Before freezing an applicable reconstruction,
anchor ALL bounded methodContext.selections already delivered by read_segment in model-authored
facts, grouping related source statements meaningfully. Mentioning them only in scopeLimits does
not anchor facts. Keep qualifications and conflicting accounts descriptive; do not turn a cited
author's statement into established truth. Use current-task read selection IDs, not packet ranges.
coverageGaps names assigned blocks only; recorded context omissions belong in scopeLimits.
The host checks source-range coverage before freezing, not relevance, meaning or completeness.
No facts are filled in automatically. A rejected draft is not frozen; correct it within the same
two-correction and task-request allowances. Once accepted, reconstruction cannot be amended or repeated.
Non-applicable/unassessable units may finish without a question; no finding quota or new pass.`;
export const SCOPING_PREPARATION_INSTRUCTION = LEGACY_SCOPING_PREPARATION_INSTRUCTION
  + `\nThe facts array permits at most 24 model-authored entries for local facts plus bounded context.
Group related facts when needed; each fact's selectionIds still permits at most 12 current handles.
scopeLimits must be an array of strings; coverageGaps must be an array of objects, not strings.
The larger fact-list capacity changes neither the context cap nor request/output/correction budgets.`;
export const scopingPreparationInstruction = (p:unknown) => p === SCOPING_PREPARATION
  ? SCOPING_PREPARATION_INSTRUCTION : LEGACY_SCOPING_PREPARATION_INSTRUCTION;

type Range = {blockId:string;start:number;end:number};
type Receipt = Range & {selectionId:string};
export function scopingPreparation(attempt: {scopingPreparationPolicy?:string;methodContext:{spans:Range[]}; read:Receipt[]}, facts:{evidence:Receipt[]}[]) {
  const required = attempt.methodContext.spans;
  const evidence = facts.flatMap(f => f.evidence);
  const missing = required.filter(s => !rangeCovered(s, evidence));
  return {policy:attempt.scopingPreparationPolicy ?? SCOPING_PREPARATION, requiredContextRanges:required.length,
    missingContext:missing.map(s => ({...s, selectionIds:attempt.read
      .filter(q => q.blockId === s.blockId && q.start < s.end && q.end > s.start).map(q => q.selectionId)})),
    sourceCoverageComplete:missing.length === 0, semanticCoverageVerified:false};
}

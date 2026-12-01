/** Bounded original-source continuity for new scoping scans, never another appraisal pass. */
import {reconstructedSourceContext} from "./qualitative-context.ts";
export const SCOPING_CONTEXT = {
  version: "scoping-source-context-1", maxCharacters: 6000, maxPassages: 12,
  priority: "nearest_assigned_source",
} as const;
export const SCOPING_CONTEXT_INSTRUCTION = `read_segment also delivers methodContext.selections:
bounded original source passages from completed reconstructions in this job, with fresh current-task
read handles. Compare the assigned claims with relevant original eligibility, screening, report/study
units, charting and scope statements before freezing the one reconstruction. These are source text,
not prior summaries or judgments, and do not authorize re-review of earlier units. Only assigned
selections can be new targets. The 6000-character/twelve-passage cap prioritizes source positions
nearest this segment, not semantic relevance; inspect omissions and read needed context within the
existing allowance. Packet ranges alone give no reading credit. coverageGaps names assigned blocks
only; context omissions belong in scopeLimits. No extra request, funding, checklist requirement,
source-paper verification, numerical replay or semantic certificate is added.`;
export function scopingContext(document: Record<string, any>, attempts: Record<string, any>[], jobId: string, unit: Record<string, any>) {
  return reconstructedSourceContext(document, attempts, jobId, unit, SCOPING_CONTEXT, true);
}

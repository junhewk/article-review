/** Quantitative source continuity, not stored appraisal, a calculator or another review pass. */
import {reconstructedSourceContext} from "./qualitative-context.ts";
export const QUANTITATIVE_CONTEXT = {
  version: "quantitative-source-context-1", maxCharacters: 6000, maxPassages: 12,
} as const;
export const QUANTITATIVE_CONTEXT_INSTRUCTION = `read_segment also delivers methodContext.selections:
bounded exact source passages from earlier completed reconstructions in this job, with fresh
current-task selection IDs. Compare the assigned claims with these original statements about
aims, populations, units, measurement definitions/timepoints, analysis and scope before freezing
the one reconstruction. They are not previous judgments or a second review of earlier sections.
Only assigned selections can be new targets; context selections may ground comparisons.
The packet's ranges alone grant no reading credit. Context can omit or truncate relevant text;
record limitations and read more within the existing allowance when needed. coverageGaps names
assigned-unit blocks only; context omissions belong in scopeLimits. No semantic verification,
finding quota, automatic second pass, extra request or extra funding is conferred.`;
export function quantitativeContext(document: Record<string, any>, attempts: Record<string, any>[], jobId: string, unit: Record<string, any>) {
  return reconstructedSourceContext(document, attempts, jobId, unit, QUANTITATIVE_CONTEXT);
}

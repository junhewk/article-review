/** Structural publication checks only. Neither source overlap nor reading proves meaning. */
type Range = { blockId: string; start: number; end: number };
type Candidate = { id: string; target: Range; evidence: Range[]; methodEvidence?: Range[]; counterEvidence?: Range[] };
export const LEGACY_METHOD_PUBLICATION = "method-source-publication-1";
export const METHOD_PUBLICATION = "method-source-publication-2";
export const isMethodPublicationPolicy = (policy: unknown) => policy === METHOD_PUBLICATION || policy === LEGACY_METHOD_PUBLICATION;

/** Union coverage handles whole-block versus line selections and different task-local IDs. */
export function rangeCovered(range: Range, read: Range[]): boolean {
  let end = range.start;
  for (const r of read.filter(r => r.blockId === range.blockId).sort((a, b) => a.start - b.start)) {
    if (r.start > end) break;
    end = Math.max(end, r.end);
    if (end >= range.end) return true;
  }
  return false;
}
const grounds = (c: Candidate, policy: string) => [c.target, ...c.evidence, ...(c.methodEvidence ?? []),
  // Counterevidence has already been part of the proposal's source inspection. Changing its
  // label to target/support must not turn the same ranges into new grounds. Keep v1 frozen.
  ...(policy === METHOD_PUBLICATION ? c.counterEvidence ?? [] : [])];

export function methodPublication(candidate: Candidate & { kind: string }, previous: Candidate[], read: Range[], required: Range[], policy: string = METHOD_PUBLICATION) {
  if (!isMethodPublicationPolicy(policy)) throw new Error("Unknown methodology publication policy");
  // No semantic merge: a distinct issue sharing a question/observation's grounds stays available for human promotion.
  const possibleDuplicateOf = previous.filter(c => grounds(candidate, policy).every(q => rangeCovered(q, grounds(c, policy)))).map(c => c.id);
  const missing = candidate.kind === "reporting_gap" ? required.filter(q => !rangeCovered(q, read)) : [];
  const holds = [
    ...(possibleDuplicateOf.length ? ["previous_source_grounds"] : []),
    ...(missing.length ? ["reporting_gap_incomplete_reading"] : []),
  ];
  return { policy, holds, possibleDuplicateOf, semanticEquivalenceVerified: false,
    ...(candidate.kind === "reporting_gap" ? { reportingGapCoverage: {
      requiredRanges: required.length, unreadRanges: missing.map(q => ({...q})),
      complete: !missing.length, absenceVerified: false,
    } } : {}),
  };
}

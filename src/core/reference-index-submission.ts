/** Submission coverage for native recognized citation blocks, never a semantic certificate. */
import {ReviewError, CorrectableToolInput} from "./errors.ts";
import {partitionSegments, citationNumbers, authorYearKeys} from "./references.ts";
import { structureOf } from "./document-structure.ts";

type Obj = Record<string, any>;
export const INDEX_SUBMISSION = "native-citation-index-submission-1";
export const INDEX_SUBMISSION_INSTRUCTION = `Index links must be actual propose_reference_link tool
submissions, never JSON in prose or descriptions in the finish summary. Before finishing below
the existing batch limit, submit links covering the native recognized citation block/reference
pairs in indexSubmission.pending. Read each actual block first; this inventory is navigation,
not reading credit. A link still needs a model-authored exact claim and reference IDs. No links
are created automatically. The check is block/reference submission coverage, not sentence-level
completeness, correct attribution or source support. Unrecognized/ambiguous markers and notes
may need manual indexing; a full batch remains partial, not an all-citations certificate.
Correct a rejected input and submit it again; this implies no extra review.`;

export function validateIndexSubmission(job: Obj, artifact?: Obj): void {
  if (job.indexSubmissionPolicy !== undefined && job.indexSubmissionPolicy !== INDEX_SUBMISSION)
    throw new ReviewError("Unknown reference index submission policy");
  if (artifact && artifact.indexSubmissionPolicy !== job.indexSubmissionPolicy)
    throw new ReviewError("Reference index submission policy changed");
}

/** Reuse the mechanical parser, excluding bibliography/provisional/ambiguous identities.
 * The same marker repeated in a block is one navigation pair, not one semantic claim.
 */
export function recognizedCitationPairs(document: Obj, entries: Obj[]): {blockId:string;referenceId:string}[] {
  const [body] = partitionSegments(document.segments, structureOf(document));
  const byLocator = new Map<string,string[]>();
  for (const p of body) byLocator.set(p.locator,[...(byLocator.get(p.locator) ?? []),p.text]);
  const marker = (e:Obj) => e.number !== undefined ? "number:"+e.number : "key:"+e.key;
  const counts = new Map<string,number>();
  for (const e of entries) if (!e.boundaryUnverified) counts.set(marker(e),(counts.get(marker(e)) ?? 0)+1);
  const rows:{blockId:string;referenceId:string}[] = [];
  for (const segment of document.segments) {
    const text = (byLocator.get(segment.locator) ?? []).filter(t => segment.text.includes(t)).join("\n"),
      numbers = citationNumbers(text), keys = authorYearKeys(text);
    for (const entry of entries) {
      if (entry.boundaryUnverified) continue;
      const matches = entry.number !== undefined ? numbers.has(entry.number) : keys.has(entry.key);
      const unambiguous = counts.get(marker(entry)) === 1;
      if (matches && unambiguous) rows.push({blockId:segment.segment_id, referenceId:entry.reference_id});
    }
  }
  return rows;
}

export function indexSubmission(document: Obj, job: Obj, limit: number) {
  validateIndexSubmission(job);
  const required = recognizedCitationPairs(document, job.entries);
  const missing = required.filter(q => !job.links.some((l:Obj) => l.claim.blockId === q.blockId && l.referenceIds.includes(q.referenceId)));
  return {policy:INDEX_SUBMISSION, recognizedPairs:required.length, submittedPairs:required.length-missing.length,
    pendingCount:missing.length, pending:missing.slice(0,limit), batchLimitReached:job.links.length >= limit,
    readCredit:false, semanticCoverageVerified:false,
    limits:"Native numbered/author-year block/reference pairs only, not every sentence, note, unrecognized marker, identity or meaning."};
}

export function requireIndexSubmission(document: Obj, job: Obj, limit: number) {
  const coverage = indexSubmission(document, job, limit);
  if (!coverage.batchLimitReached && coverage.pendingCount) throw new CorrectableToolInput(
    "Index not finished: recognized citation blocks still have no submitted links. Call propose_reference_link as a real tool after reading each block; prose JSON and a finish summary are not submissions. No links or reading credit were inferred.",
    {...coverage, indexFinished:false, noAutomaticSubmission:true, noNewReadCredit:true, noExtraAllowance:true, freshRetryAllowed:false});
  return coverage;
}

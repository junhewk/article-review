/** Manuscript-meaning declarations: provenance and state checks, never an entailment judge. */
import { CorrectableToolInput } from "./errors.ts";
import { IDENT, TEXT, array, enumOf, obj } from "./schema.ts";
import { cpLength } from "./compat/text.ts";

type Obj = Record<string, any>;
export const POLICY = "claim-meaning-reviewer-1";
export const VERSION = "reference-component-accounting-5";
export const SCHEMA = { ...obj({ status: enumOf("single_explicit", "both_explicit", "alternatives_remain", "insufficient_context"),
  alternatives: array(TEXT, 4) }), type: ["object", "null"] };
export const BASIS_SCHEMA = array(IDENT, 7);
export const INSTRUCTION = "Separate manuscript meaning from source support. On each manuscript_ambiguity component submit meaning: "
  + "{status: single_explicit, both_explicit, alternatives_remain or insufficient_context, alternatives: [bounded candidate meanings]}. "
  + "single_explicit needs exactly one meaning, both_explicit at least two explicitly asserted meanings, alternatives_remain at least two. "
  + "An unselected future purpose is not a universal assertion about all candidates. Never choose manuscript intent from source wording. "
  + "alternatives_remain/insufficient_context require verdict=unresolved and interpretation=resolution=null; keep conditional source notes in reason/limits. "
  + "Partial support means mixed evidence for a settled claim, not different outcomes under undecided meanings. Other components use meaning=null. "
  + "For a question, questionBasis must list every component it depends on; otherwise use []. Unsettled meaning cannot ground a citation objection. "
  + "A question that depends on a model-proposed resolution is labelled as such for the reader; it is not confirmed. "
  + "No extra assessor or automatic adoption.";

const feedback = (message: string, components: string[] = []): never => { throw new CorrectableToolInput(message, {
  components, planUnchanged: true, noExtraAllowance: true, freshRetryAllowed: false,
}); };
const text = (v: unknown) => typeof v === "string" && !!v.trim() && cpLength(v) <= TEXT.maxLength;

/** Called after all evidence checks, so a meaning correction cannot hide forged/unread evidence. */
export function derive(params: Obj, dimensions: Obj[], resolved: Obj[]): Obj {
  const pending: string[] = [];
  for (const row of resolved) {
    const dim = dimensions.find(d => d.id === row.componentId)!;
    const ambiguous = dim.status === "uncertain" && dim.uncertaintyBasis === "manuscript_ambiguity";
    const m = row.meaning;
    if (!ambiguous) {
      if (m !== null) feedback("Only a manuscript-ambiguous component has a meaning decision; other components need meaning=null", [dim.id]);
      continue;
    }
    if (!m || typeof m !== "object" || Array.isArray(m) || Object.keys(m).sort().join() !== "alternatives,status"
      || !["single_explicit", "both_explicit", "alternatives_remain", "insufficient_context"].includes(m.status)
      || !Array.isArray(m.alternatives) || m.alternatives.length > 4 || m.alternatives.some((a: unknown) => !text(a))
      || new Set(m.alternatives.map((a: string) => a.trim())).size !== m.alternatives.length)
      feedback("Declare a bounded, distinct manuscript-meaning decision separately from source support", [dim.id]);
    if (m.status === "single_explicit" ? m.alternatives.length !== 1
      : ["both_explicit", "alternatives_remain"].includes(m.status) && m.alternatives.length < 2)
      feedback("A single explicit meaning needs one alternative; both/undecided alternatives need at least two", [dim.id]);
    if (["alternatives_remain", "insufficient_context"].includes(m.status)) {
      if (row.verdict !== "unresolved" || row.interpretation !== null || row.resolution !== null)
        feedback("Unsettled manuscript meaning stays unresolved, with interpretation=resolution=null; conditional source notes are not partial support", [dim.id]);
    } else {
      if (!text(row.interpretation) || !text(row.resolution)) feedback("An explicit meaning needs an interpretation, rationale and actual manuscript grounds", [dim.id]);
      pending.push(dim.id);
    }
  }
  const basis = params.questionBasis;
  if (!Array.isArray(basis) || basis.length > 7 || new Set(basis).size !== basis.length
    || basis.some(id => typeof id !== "string" || !resolved.some(r => r.componentId === id && r.applicable
      && ["partial", "contradicted"].includes(r.verdict) && r.evidence.length
      && !["alternatives_remain", "insufficient_context"].includes(r.meaning?.status)))
    || (params.question === null ? basis.length !== 0 : basis.length === 0))
    feedback("questionBasis must identify the problematic, source-grounded components the question depends on; unsettled meaning is not eligible");
  // A question resting on a model-resolved meaning is shown with that label, not held back.
  const dependsOnModelMeaning = basis.filter((id: string) => pending.includes(id));
  return { ...params, meaningPolicy: POLICY, meaningReview: { status: pending.length ? "model_resolved" : "not_required",
    modelResolvedComponentIds: pending, questionDependsOn: dependsOnModelMeaning } };
}

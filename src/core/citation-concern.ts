/** Structural consistency, not a semantic judge or automatic question generator. */
import { CorrectableToolInput, ReviewError } from "./errors.ts";
import { TEXT, checkValue, enumOf, obj } from "./web-review.ts";
export const CONCERN_POLICY = "explicit-contradiction-disposition-1";
export const EXCLUSIVE_POLICY = "exclusive-citation-disposition-2";
export const CHOICE_SCHEMA = obj({ kind: enumOf("question", "no_question"), text: TEXT });
export function validateConcernInput(job: Record<string, any>, artifact?: Record<string, any>): void {
  if (job.concernPolicy !== undefined && ![CONCERN_POLICY, EXCLUSIVE_POLICY].includes(job.concernPolicy))
    throw new ReviewError("Unknown citation concern policy");
  if (artifact && artifact.concernInputPolicy !== (job.concernPolicy === EXCLUSIVE_POLICY ? EXCLUSIVE_POLICY : undefined))
    throw new ReviewError("Citation concern input policy changed");
}
export const EXCLUSIVE_INSTRUCTION = "Choose exactly one concern object: {kind: question, text: the concrete citation-use question} "
  + "or {kind: no_question, text: why no substantive concern is proposed}. A definite consequential error can be a concern. "
  + "The text belongs only to the chosen kind. Do not submit separate question/noQuestionReason fields. "
  + "Use questionBasis for the question's problematic source-grounded components, or [] for no_question. "
  + "No question is required for supported, unresolved or non-problematic partial comparisons. "
  + "The core copies your chosen text, never generates a question or changes your decision. Meaning holds still apply. "
  + "No new assessor, inference, correction allowance, funding or adoption.";
export const CONCERN_INSTRUCTION = "A definite, consequential citation error is a concern too, not 'no doubt' merely because it is certain. "
  + "For a concrete concern, save a specific citation-use question. If the host derives contradicted and question=null, "
  + "you must explicitly explain in noQuestionReason why that difference is not a substantive concern in this use. "
  + "No question is required for supported, unresolved or non-problematic partial comparisons. "
  + "Do not invent a question, request generic verification or run another review; this is one submission decision within this task.";

/** Decode the exclusive input without discarding prose or inferring a semantic decision. */
export function decodeConcern(params: Record<string, any>): Record<string, any> {
  if (Object.hasOwn(params, "question") || Object.hasOwn(params, "noQuestionReason"))
    throw new ReviewError("Exclusive citation input cannot mix separate question/noQuestionReason fields");
  checkValue(params.concern, CHOICE_SCHEMA);
  const { concern, ...rest } = params;
  return { ...rest, concernInput: { ...concern }, question: concern.kind === "question" ? concern.text : null,
    ...(concern.kind === "no_question" ? { noQuestionReason: concern.text } : {}) };
}

export function concernDisposition(record: Record<string, any>, policy = CONCERN_POLICY): Record<string, any> {
  if (![CONCERN_POLICY, EXCLUSIVE_POLICY].includes(policy)) throw new ReviewError("Unknown citation concern policy");
  const held = record.meaningPolicy === "claim-meaning-reviewer-1" && record.meaningReview?.questionHeld;
  const q = held ? record.proposedQuestion : record.question, reason = record.noQuestionReason;
  if (policy === EXCLUSIVE_POLICY) {
    checkValue(record.concernInput, CHOICE_SCHEMA);
    const c = record.concernInput;
    if (c.kind === "question" ? q !== c.text || reason !== undefined : q !== null || reason !== c.text)
      throw new ReviewError("Exclusive citation choice changed during derivation");
  }
  const feedback = (message: string): never => { throw new CorrectableToolInput(message, {
    policy, derivedVerdict: record.verdict, assessmentSaved: false,
    choices: policy === EXCLUSIVE_POLICY
      ? ["concern={kind: question, text: a specific substantive concern, including a definite error}",
        "concern={kind: no_question, text: why no substantive concern is proposed}"]
      : ["Specific question for a substantive concern, including a definite error",
        "question=null plus noQuestionReason explaining why the contradiction is not a substantive concern"],
    noAutomaticQuestion: true, continueWithinOriginalAllowance: true, freshRetryAllowed: false,
  }); };
  if (typeof q === "string" && !q.trim()) feedback("A concern question cannot be blank");
  if (reason !== undefined && (q !== null || policy === CONCERN_POLICY && record.verdict !== "contradicted"))
    feedback("noQuestionReason is only for a contradicted comparison explicitly saved without a question");
  if (record.verdict === "contradicted" && q === null && (typeof reason !== "string" || !reason.trim()))
    feedback("Contradicted evidence with question=null needs an explicit concern decision: supply a specific question or noQuestionReason");
  return { ...record, concernPolicy: policy,
    concernDisposition: held ? "meaning_confirmation_required" : q !== null ? "question" : record.verdict === "contradicted" ? "no_concern_declared" : "no_question" };
}

/**
 * core/src/crp_core/reference_components.py: frozen model-proposed claim dimensions; enforce
 * accounting, not entailment. Offsets are code points into the citation's claim quote.
 */
import { CorrectableToolInput, ReviewError } from "./errors.ts";
import { ASSESSMENT, hash } from "./reference-review.ts";
import { resolveInputBound, splitlinesKeepends } from "./reference-selections.ts";
import * as context from "./reference-context.ts";
import * as meaning from "./citation-meaning.ts";
import { cpLength, cpSlice, rstrip, strip } from "./compat/text.ts";
import { IDENT, TEXT, array, checkValue, enumOf, obj } from "./web-review.ts";
import { contains, dget, fresh, isDict, iter, key, need, pySet, pySorted, same, truthy } from "./python-values.ts";

type Obj = Record<string, any>;

export const VERSION = "reference-component-accounting-1";
export const SOURCE_UNCERTAINTY = "claim-source-uncertainty-1";
export const SOURCE_VERSION = "reference-component-accounting-2";
export const CONTEXT_UNCERTAINTY = "claim-manuscript-context-1";
export const CONTEXT_VERSION = "reference-component-accounting-3";
export const READABLE_CONTEXT_UNCERTAINTY = context.READABLE_POLICY;
export const READABLE_CONTEXT_VERSION = "reference-component-accounting-4";
export const MEANING_UNCERTAINTY = meaning.POLICY;
export const MEANING_VERSION = meaning.VERSION;
export const usesManuscriptContext = (policy: unknown): boolean => policy === CONTEXT_UNCERTAINTY || policy === READABLE_CONTEXT_UNCERTAINTY || policy === MEANING_UNCERTAINTY;
export const allowsClearContext = (policy: unknown): boolean => policy === READABLE_CONTEXT_UNCERTAINTY || policy === MEANING_UNCERTAINTY;
export const CONTEXT_INSTRUCTION = "Freeze the seven manuscript dimensions before any assessment reading, with uncertaintyBasis "
  + "manuscript_ambiguity (unclear manuscript meaning), source_verification (clear claim awaiting source checks), or null "
  + "for present/not_stated. The plan, original quote and basis stay immutable. Within this same assessment, use "
  + "read_citation_context to investigate manuscript ambiguity using the bounded manuscript context, not the cited "
  + "paper's wording or guesses about author intent. If the manuscript context explicitly settles the meaning, submit "
  + "that meaning in interpretation, the explanation in resolution, and its actual-read IDs in manuscriptEvidence, "
  + "including manuscript text beyond the frozen claim excerpt. Rereading the same excerpt alone is insufficient. "
  + "A grounded manuscript interpretation may be preserved while its source verdict remains unresolved; do not "
  + "discard a clarified meaning merely because source support is still unknown. "
  + "Only then may that dimension receive supported/partial/contradicted, also requiring actual-read cited-source "
  + "evidence in evidence. Context resolves manuscript meaning; it never proves source support. If multiple meanings "
  + "remain plausible or context is insufficient, keep unresolved, interpretation=null and resolution=null, and explain "
  + "the alternatives/needed clarification in reason/limits. Read context may be retained in manuscriptEvidence. "
  + "For source_verification, a non-unresolved verdict needs read source evidence and resolution; interpretation=null "
  + "and manuscriptEvidence=[]. Other components also use interpretation=null, manuscriptEvidence=[], resolution=null. "
  + "Submit all three fields on every component. Previews, index or preparation reads grant no current context credit. "
  + "Do not invent an interpretation, rewrite the manuscript, promote a genuine partial, or add another review pass, "
  + "fresh retry or budget. Disambiguation and entailment remain model judgments, not certified meaning.";
export const SOURCE_INSTRUCTION = "Before reading sources, classify an uncertain dimension's uncertaintyBasis as "
  + "manuscript_ambiguity (the manuscript meaning is unclear) or source_verification (the manuscript claim is clear, "
  + "but source wording/support remains to be checked). Use null for present/not_stated. Do not mark a clear claim "
  + "ambiguous merely because its source has not been read. The plan and basis remain frozen. Manuscript ambiguity "
  + "must remain unresolved. In this same assessment, source_verification may receive supported, partial or contradicted "
  + "only with actual-read evidence and an explicit resolution explaining what the source establishes and what remains "
  + "limited. Otherwise keep unresolved. Each component must include resolution: null except for a non-unresolved "
  + "source_verification judgment, which needs that rationale. Do not promote a genuine partial judgment to supported, "
  + "infer manuscript intent from sources, or add another review pass. These are model judgments, not certified entailment.";
export const READABLE_CONTEXT_INSTRUCTION = CONTEXT_INSTRUCTION
  + " The core assertion may be present or uncertain, never not_stated: an identified assertion can have ambiguous "
  + "meaning. Read bounded manuscript context after freezing any plan, including an all-clear plan, to inspect "
  + "definitions rather than relying on index/preparation explanations. Do not invent an ambiguous dimension to "
  + "unlock reading. Dimensions marked present/not_stated keep interpretation/resolution=null and manuscriptEvidence=[]; their context "
  + "reads remain in the separate manuscript read ledger. Reading cannot rewrite a frozen clear plan, create source "
  + "support, or certify author intent. A genuinely ambiguous assertion uses the same grounded interpretation or "
  + "unresolved-abstention rules as any other ambiguous dimension.";
export const CLAIM_SELECTIONS = "claim-component-selection-1";
export const DERIVATION = "component-evidence-union-3";
export const MAX_SELECTIONS: number = ASSESSMENT.properties.coverage.items.properties.evidence.maxItems;
export const DIMENSIONS: Record<string, string> = {
  assertion: "핵심 주장·관계",
  quantity: "수치·효과 추정치",
  comparator: "비교 대상·기준군",
  population_context: "대상·상황·범위",
  method_conditions: "연구 설계·모형·조건",
  certainty: "확실성·인과 해석",
  other: "그 밖의 인용 내용",
};
const KINDS = Object.keys(DIMENSIONS);
const STATUSES = ["present", "not_stated", "uncertain"];
const BASES = ["manuscript_ambiguity", "source_verification"];
const BASIS_SCHEMA = { type: ["string", "null"], enum: [null, ...BASES] };

export function validateUncertainty(job: Obj, artifact?: Obj): void {
  if (job.componentUncertaintyPolicy !== undefined && ![SOURCE_UNCERTAINTY, CONTEXT_UNCERTAINTY, READABLE_CONTEXT_UNCERTAINTY, MEANING_UNCERTAINTY].includes(job.componentUncertaintyPolicy))
    throw new ReviewError("Unknown reference component uncertainty policy");
  if (artifact && artifact.componentUncertaintyPolicy !== job.componentUncertaintyPolicy)
    throw new ReviewError("Reference component uncertainty policy changed");
}

export function componentVersion(job: Obj): string {
  validateUncertainty(job);
  return job.componentUncertaintyPolicy === MEANING_UNCERTAINTY ? MEANING_VERSION
    : job.componentUncertaintyPolicy === READABLE_CONTEXT_UNCERTAINTY ? READABLE_CONTEXT_VERSION
    : job.componentUncertaintyPolicy === CONTEXT_UNCERTAINTY ? CONTEXT_VERSION
    : job.componentUncertaintyPolicy === SOURCE_UNCERTAINTY ? SOURCE_VERSION : VERSION;
}

function sourcePolicy(policy?: unknown): boolean {
  if (policy !== undefined && policy !== SOURCE_UNCERTAINTY && !usesManuscriptContext(policy)) throw new ReviewError("Unknown reference component uncertainty policy");
  return policy !== undefined;
}

function checkBasis(row: Obj, frozen = false): void {
  if (row.status === "uncertain" ? !BASES.includes(row.uncertaintyBasis) : row.uncertaintyBasis !== null) {
    if (frozen) throw new ReviewError("Frozen component uncertainty basis changed");
    throw new CorrectableToolInput("Declare manuscript_ambiguity or source_verification for an uncertain dimension; otherwise uncertaintyBasis must be null",
      { noExtraAllowance: true, freshRetryAllowed: false });
  }
}
export const PLAN_SCHEMA = obj({ dimensions: array(obj({
  kind: enumOf(...KINDS), status: enumOf(...STATUSES),
  quote: { type: "string", maxLength: 12000 }, reason: TEXT,
}), KINDS.length) });
export const COMPONENT_SCHEMA = array(obj({
  componentId: IDENT, verdict: enumOf("supported", "partial", "contradicted", "unresolved"),
  reason: TEXT,
  evidence: array(obj({ selectionId: IDENT }), 64),
}), KINDS.length);

/** A str method on a value that must be a str (else AttributeError). */
function str(v: unknown, method: string): string {
  if (typeof v !== "string") throw new TypeError(`object has no attribute '${method}'`);
  return v;
}

/** {k for k in values} == {k for k in wanted}, keys of a dict or items of a list, as Python's sets. */
function sameKeys(value: unknown, wanted: string[]): boolean {
  const keys = pySet(iter(value));
  return keys.size === wanted.length && wanted.every(k => keys.has(k));
}

/** Exact full claim and physical lines only; no inferred clause/semantic boundaries. */
export function claimSelections(document: Obj, job: Obj, link: Obj): Obj[] {
  const text = str(need(need(link, "claim"), "quote"), "splitlines");
  // dict.fromkeys(spans): the first of each (lo, hi), in order.
  const spans = new Map<string, [number, number]>([[`0,${cpLength(text)}`, [0, cpLength(text)]]]);
  let start = 0;
  for (const line of splitlinesKeepends(text).slice(0, 256)) {
    // Only \r and \n are stripped: a line ending in \f, \x1c or U+2028 keeps it.
    const end = start + cpLength(rstrip(line, "\r\n"));
    if (strip(cpSlice(text, start, end)) && !spans.has(`${start},${end}`)) spans.set(`${start},${end}`, [start, end]);
    start += cpLength(line);
  }
  return [...spans.values()].map(([lo, hi]) => ({
    selectionId: "claim-sel-" + hash([CLAIM_SELECTIONS, need(document, "sha256"), need(job, "id"), need(link, "id"), link.claim, lo, hi]).slice(0, 24),
    quote: cpSlice(text, lo, hi), start: lo, end: hi,
  }));
}

export function selectionSchema(options: Obj[], policy?: unknown): Obj {
  return obj({ dimensions: array(obj({
    kind: enumOf(...KINDS), status: enumOf(...STATUSES),
    selectionId: { type: ["string", "null"], enum: [null, ...iter(options).map((q: Obj) => need(q, "selectionId"))] },
    reason: TEXT,
    ...(sourcePolicy(policy) ? { uncertaintyBasis: fresh(BASIS_SCHEMA) } : {}),
  }), KINDS.length) });
}

/** Keep exact-quote compatibility; current model tools select issued claim IDs instead. */
export function resolvePlan(document: Obj, job: Obj, link: Obj, params: any): Obj {
  const policy = job.componentUncertaintyPolicy;
  const current = sourcePolicy(policy);
  const rows = isDict(params) ? dget(params, "dimensions") : null;
  if (!Array.isArray(rows) || !rows.some(row => isDict(row) && Object.hasOwn(row, "selectionId"))) {
    checkPlan(params, policy);
    return params;
  }
  if (!sameKeys(params, ["dimensions"])) throw new ReviewError("Unexpected component plan fields");
  // A Map: keys are issued ids.
  const known = new Map(claimSelections(document, job, link).map(q => [q.selectionId, q]));
  const normalized: Obj[] = [];
  for (const row of rows) {
    if (!isDict(row) || !sameKeys(row, ["kind", "status", "selectionId", "reason", ...(current ? ["uncertaintyBasis"] : [])])) {
      throw new ReviewError("Select claim evidence IDs without retyping or mixing quotes");
    }
    const sid = row.selectionId;
    let quote: string;
    if (same(row.status, "not_stated")) {
      if (sid !== null) throw new ReviewError("A not_stated dimension needs selectionId=null");
      quote = "";
    } else {
      if (typeof sid !== "string" || !known.has(sid)) throw new ReviewError("Claim evidence must be issued for this exact citation task");
      quote = known.get(sid)!.quote;
    }
    normalized.push({ kind: row.kind, status: row.status, quote, reason: row.reason,
      ...(current ? { uncertaintyBasis: row.uncertaintyBasis } : {}) });
  }
  const value = { dimensions: normalized };
  checkPlan(value, policy);
  return value;
}

export function checkPlan(params: any, policy?: unknown): void {
  const current = sourcePolicy(policy);
  // The legacy scalar checker rejects every blank string, regardless of schema.
  // This tool alone permits quote='' for a not_stated dimension.
  const shape = fresh(PLAN_SCHEMA);
  if (current) shape.properties.dimensions.items.properties.uncertaintyBasis = fresh(BASIS_SCHEMA);
  delete shape.properties.dimensions.items.properties.quote;
  if (!isDict(params) || !sameKeys(params, ["dimensions"])) throw new ReviewError("Unexpected component plan fields");
  const rows = params.dimensions;
  if (!Array.isArray(rows)) throw new ReviewError("Invalid claim dimension list");
  for (const row of rows) {
    if (!isDict(row) || !sameKeys(row, ["kind", "status", "quote", "reason", ...(current ? ["uncertaintyBasis"] : [])])
      || typeof row.quote !== "string" || cpLength(row.quote) > 12000) {
      throw new ReviewError("Invalid claim dimension fields or quote");
    }
  }
  checkValue({ dimensions: rows.map(row => Object.fromEntries(Object.entries(row).filter(([k]) => k !== "quote"))) }, shape);
  if (current) for (const row of rows) checkBasis(row);
}

export function assessmentSchema(policy?: unknown): Obj {
  const schema = fresh(COMPONENT_SCHEMA);
  if (sourcePolicy(policy)) {
    schema.items.properties.resolution = { ...TEXT, type: ["string", "null"] };
    schema.items.required.push("resolution");
  }
  if (usesManuscriptContext(policy)) {
    schema.items.properties.interpretation = { ...TEXT, type: ["string", "null"] };
    schema.items.properties.manuscriptEvidence = array(obj({ selectionId: IDENT }), context.MAX_SELECTIONS);
    schema.items.required.push("interpretation", "manuscriptEvidence");
  }
  if (policy === MEANING_UNCERTAINTY) {
    schema.items.properties.meaning = fresh(meaning.SCHEMA);
    schema.items.required.push("meaning");
  }
  return obj({ reason: TEXT, limits: TEXT, components: schema,
    ...(policy === MEANING_UNCERTAINTY ? { questionBasis: fresh(meaning.BASIS_SCHEMA) } : {}) });
}

/** [i for i in range(len(claim)) if claim.startswith(quote, i)], by code point. */
function occurrences(claim: unknown, quote: unknown): number[] {
  // len(claim) is taken even when the falsy quote (a not_stated dimension) skips every test.
  const n = typeof claim === "string" ? cpLength(claim) : iter(claim).length;
  if (!truthy(quote) || !n) return [];
  const c = Array.from(str(claim, "startswith")), q = Array.from(quote as string);
  const found: number[] = [];
  for (let i = 0; i < c.length; i++) {
    let j = 0;
    while (j < q.length && i + j < c.length && c[i + j] === q[j]) j++;
    if (j === q.length) found.push(i);
  }
  return found;
}

export function freeze(document: Obj, job: Obj, link: Obj, params: Obj): Obj {
  const version = componentVersion(job);
  const current = version !== VERSION;
  if (current) checkPlan(params, job.componentUncertaintyPolicy);
  const rows: Obj[] = iter(need(params, "dimensions"));
  if (!same(pySorted(rows.map(row => need(row, "kind"))), pySorted(KINDS))) {
    throw new ReviewError("Account for each claim dimension exactly once");
  }
  const byKind = (kind: string) => rows.find(row => same(row.kind, kind))!;
  const assertionStatus = need(byKind("assertion"), "status");
  if (assertionStatus !== "present" && !(allowsClearContext(job.componentUncertaintyPolicy) && assertionStatus === "uncertain"))
    throw new ReviewError("Identify the citation's core assertion");
  const claim = need(need(link, "claim"), "quote");
  const frozen: Obj[] = [];
  for (const kind of KINDS) {
    const row = fresh(byKind(kind));
    const quote = need(row, "quote");
    if (same(need(row, "status"), "not_stated")) {
      if (truthy(quote)) throw new ReviewError("A not_stated dimension must have an empty quote");
    } else if (!strip(str(quote, "strip")) || !contains(claim, quote)) {
      throw new ReviewError("A claim component needs an exact manuscript excerpt");
    }
    row.id = "cmp-" + hash([version, need(document, "sha256"), need(job, "id"), need(link, "id"), kind, row.status, quote,
      ...(current ? [row.uncertaintyBasis] : [])]).slice(0, 24);
    row.label = DIMENSIONS[kind];
    // All occurrences, not a guessed location when identical text repeats.
    row.spans = occurrences(claim, quote).map(i => ({ start: i, end: i + cpLength(quote) }));
    frozen.push(row);
  }
  return { contract: version, claimHash: hash(link.claim), dimensions: frozen, semanticCompletenessVerified: false };
}

export function aggregate(verdicts: unknown[]): string {
  if (verdicts.every(v => same(v, "supported"))) return "supported";
  if (contains(verdicts, "contradicted")) return "contradicted";
  if (verdicts.every(v => same(v, "unresolved"))) return "unresolved";
  return "partial";
}

const PROBLEMS = ["partial", "contradicted"];

function requireQuestionEligibility(params: Obj, verdict: string, active: Obj[]): void {
  const question = need(params, "question");
  if (question !== null && !PROBLEMS.includes(verdict)) throw new ReviewError("Supported or unresolved comparisons must use question=null");
  if (question !== null && !active.some(row => PROBLEMS.some(p => same(row.verdict, p)) && truthy(row.evidence)))
    throw new ReviewError("A question needs a problematic component with read evidence");
}

/** Resolve component evidence once and derive coverage; never repair model prose. */
export function derive(artifact: Obj, link: Obj, params: Obj): Obj {
  const current = sourcePolicy(artifact.componentUncertaintyPolicy);
  const contextual = usesManuscriptContext(artifact.componentUncertaintyPolicy);
  const plan = dget(artifact, "componentPlan");
  if (!truthy(plan) || !same(need(plan, "claimHash"), hash(need(link, "claim")))) {
    throw new ReviewError("Freeze claim components before assessing sources");
  }
  const version = componentVersion(artifact);
  if (current && (plan.contract !== version || artifact.componentContract !== version))
    throw new ReviewError("Reference component contract changed; create a fresh phase");
  // Maps: component and reference ids come from data.
  const known = new Map<unknown, Obj>();
  for (const d of iter(need(plan, "dimensions")) as Obj[]) known.set(key(need(d, "id")), d);
  const expected = [...known].filter(([, d]) => !same(need(d, "status"), "not_stated")).map(([cid]) => cid);
  const rows: Obj[] = iter(need(params, "components"));
  const supplied = rows.map(row => need(row, "componentId"));
  const suppliedSet = pySet(supplied);
  if (supplied.length !== suppliedSet.size || !expected.every(cid => suppliedSet.has(cid))
    || ![...suppliedSet.keys()].every(cid => known.has(cid))) {
    throw new ReviewError("Assess every frozen component exactly once");
  }
  const used = new Map<unknown, Map<unknown, Obj>>();
  for (const rid of iter(need(link, "referenceIds"))) if (!used.has(key(rid))) used.set(key(rid), new Map());
  const resolved: Obj[] = [], active: Obj[] = [], uncertain: unknown[] = [], resolutionErrors: unknown[] = [], interpretationErrors: unknown[] = [];
  for (const row of rows) {
    const dim = known.get(key(row.componentId))!;
    const ambiguous = dim.status === "uncertain" && dim.uncertaintyBasis === "manuscript_ambiguity";
    const manuscriptEvidence = contextual ? context.resolve(artifact, row.manuscriptEvidence) : [];
    if (contextual) {
      if (!ambiguous && manuscriptEvidence.length) throw new ReviewError("Manuscript resolution evidence belongs only to a manuscript-ambiguous component");
      const interpreting = ambiguous && (row.verdict !== "unresolved" || row.interpretation !== null);
      if (interpreting ? typeof row.interpretation !== "string" || !strip(row.interpretation) || cpLength(row.interpretation) > TEXT.maxLength
        || !manuscriptEvidence.some(q => !strip(link.claim.quote).includes(strip(q.quote)))
        : row.interpretation !== null) interpretationErrors.push(dim.id);
    }
    if (current) {
      checkBasis(dim, true);
      const resolving = dim.status === "uncertain" && (dim.uncertaintyBasis === "source_verification" && row.verdict !== "unresolved"
        || contextual && ambiguous && (row.verdict !== "unresolved" || row.interpretation !== null));
      if (resolving ? typeof row.resolution !== "string" || !strip(row.resolution) || cpLength(row.resolution) > TEXT.maxLength
        : row.resolution !== null) resolutionErrors.push(dim.id);
    }
    if (same(dim.status, "not_stated")) {
      if (!same(need(row, "verdict"), "unresolved") || truthy(need(row, "evidence"))) {
        throw new ReviewError("A not_stated disposition must be unresolved with no evidence");
      }
      // Preserve the optional disposition and reason, not a source judgment.
      resolved.push({ ...fresh(row), applicable: false });
      continue;
    }
    if (same(dim.status, "uncertain") && !same(need(row, "verdict"), "unresolved")
      && !(current && dim.uncertaintyBasis === "source_verification" || contextual && ambiguous)) uncertain.push(dim.id);
    if (!same(need(row, "verdict"), "unresolved") && !truthy(need(row, "evidence"))) {
      throw new ReviewError("A component judgment needs actual read evidence");
    }
    const keys = iter(row.evidence).map((q: Obj) => need(q, "selectionId"));
    if (keys.length !== pySet(keys).size) throw new ReviewError("Duplicate component evidence");
    const evidence: Obj[] = [];
    for (const q of iter(row.evidence) as Obj[]) {
      const sid = q.selectionId;
      const [rid, exact] = resolveInputBound(artifact, sid);
      if (!used.has(key(rid))) throw new ReviewError("Component evidence must belong to a cited reference");
      evidence.push({ referenceId: rid, ...exact });
      used.get(key(rid))!.set(key(exact.selectionId), exact);
    }
    const record = { ...row, evidence, applicable: true, ...(contextual ? { manuscriptEvidence } : {}) };
    resolved.push(record);
    active.push(record);
  }
  const verdict = aggregate(active.map(row => row.verdict));
  const coverage: Obj[] = [];
  for (const rid of iter(link.referenceIds)) {
    const selected = used.get(key(rid))!;
    if (selected.size > MAX_SELECTIONS) throw new ReviewError("Too many unique evidence selections for one reference");
    const statuses = active.map(row => row.evidence.some((q: Obj) => same(q.referenceId, rid)) ? row.verdict : "unresolved");
    coverage.push({ referenceId: rid, verdict: aggregate(statuses),
      reason: selected.size ? "요소별 판단에서 코드가 합산한 분류입니다. 개별 이유는 요소별 기록에 보존합니다."
        : "이 문헌에 연결된 요소별 근거가 없습니다.",
      evidence: [...selected.values()] });
  }
  // Only declared uncertainty/resolution dispositions are correctable. Validate every evidence ID and
  // ownership/selection bound first, so it cannot conceal a fatal evidence rejection.
  const record = { ...fresh(params), components: resolved, coverage, verdict, coverageOrigin: DERIVATION, verdictOrigin: DERIVATION };
  if (artifact.componentUncertaintyPolicy === MEANING_UNCERTAINTY) requireQuestionEligibility(params, verdict, active);
  // Explain undecided meaning before asking for a rationale: otherwise a correction can
  // encourage rationalizing the same unsupported interpretation (the captured p109 failure).
  const derived = artifact.componentUncertaintyPolicy === MEANING_UNCERTAINTY ? meaning.derive(record, plan.dimensions, resolved) : record;
  if (uncertain.length) {
    throw new CorrectableToolInput(
      "An uncertain claim dimension must remain unresolved; the frozen plan cannot change",
      { components: uncertain.map(cid => ({ componentId: cid, allowedVerdicts: ["unresolved"] })), planUnchanged: true,
        ...(current ? { noExtraAllowance: true, freshRetryAllowed: false } : {}) },
    );
  }
  if (resolutionErrors.length) throw new CorrectableToolInput(
    contextual ? "A resolved uncertainty needs an explicit resolution grounded in actual read evidence; other dispositions need resolution=null"
      : "A source_verification judgment needs an explicit resolution grounded in actual read evidence; all other dispositions need resolution=null",
    { components: resolutionErrors, planUnchanged: true, noExtraAllowance: true, freshRetryAllowed: false });
  if (interpretationErrors.length) throw new CorrectableToolInput(
    "Resolve manuscript ambiguity only with an explicit interpretation and actual-read manuscriptEvidence beyond the frozen claim; if meaning is unsettled keep unresolved with interpretation=null",
    { components: interpretationErrors, planUnchanged: true, noExtraAllowance: true, freshRetryAllowed: false });
  if (artifact.componentUncertaintyPolicy !== MEANING_UNCERTAINTY) requireQuestionEligibility(params, verdict, active);
  return derived;
}

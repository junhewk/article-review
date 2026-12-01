/**
 * core/src/crp_core/reference_progress.py: reference acquisition progress and reviewer
 * checkpoints; never a semantic verdict. pause and resume change the job they are given, as the
 * Python does (its callers pass a copy).
 */
import { ReviewError } from "./errors.ts";
import { hash } from "./reference-review.ts";
import { alternateSources } from "./reference-candidates.ts";
import { PyError, item, iterate, pget, plans, pyIn, repr, sourcePlan, typeName } from "./scholarly.ts";
import { fresh, isDict, key, pySet, same, truthy } from "./python-values.ts";

type Obj = Record<string, any>;

export const FLOW = "reference-progress-1";

/** a - b for Python numbers (a bool is an int). */
function minus(a: unknown, b: unknown): number {
  const num = (v: unknown) => typeof v === "number" || typeof v === "boolean";
  if (!num(a) || !num(b)) throw new PyError("TypeError", `unsupported operand type(s) for -: '${typeName(a)}' and '${typeName(b)}'`);
  return Number(a) - Number(b);
}
/** next(x for x in rows if test(x)) without a default: StopIteration when none. */
function first(rows: Iterable<any>, test: (x: any) => boolean): any {
  for (const x of rows) if (test(x)) return x;
  throw new PyError("StopIteration", "");
}
/** rows[-1:] */
const lastOne = (rows: any[]) => rows.slice(-1);

export function pendingReferences(state: Obj, job: Obj, link: Obj): unknown[] {
  let pending: Obj | null = null;
  for (const q of [...iterate(pget(job, "materialRequests", []))].reverse()) {
    if (same(item(q, "linkId"), item(link, "id")) && !truthy(pget(q, "returnedForAssessment"))) { pending = q; break; }
  }
  if (!truthy(pending)) return [];
  const missing: unknown[] = [];
  for (const rid of iterate(item(pending, "referenceIds"))) {
    const rows = iterate(item(state, "sources")).filter(source => same(item(source, "candidateId"), pget(pget(item(job, "bindings"), rid, {}), "candidateId")));
    const full = rows.filter(source => pyIn(item(source, "kind"), ["fulltext", "uploaded_pdf"]));
    const latest = truthy(lastOne(full)) ? lastOne(full) : lastOne(rows);
    if (!latest.some(source => !pyIn(item(source, "id"), item(pending, "sourceIds")))) missing.push(rid);
  }
  return missing;
}

/** Every candidate of every lookup (a lookup's candidates read when reached). */
function* lookupCandidates(state: Obj): Generator<Obj> {
  for (const q of iterate(item(state, "lookups"))) yield* iterate(pget(q, "candidates", []));
}

/** {k: p[k] for k in ("provider", "kind", "url")} */
const route = (p: Obj) => ({ provider: item(p, "provider"), kind: item(p, "kind"), url: item(p, "url") });

/** Expose unattempted fixed operations, not guesses about access or source support. */
export function progress(state: Obj, job: Obj, link: Obj, force: unknown = null): Obj {
  const rows: Obj[] = [];
  if (force === null) force = pendingReferences(state, job, link);
  const attempted = new Map<unknown, unknown>();
  for (const q of iterate(item(state, "lookups"))) if (same(item(q, "jobId"), item(job, "id"))) pySet([pget(item(q, "request"), "url")], attempted);
  const tried = (url: unknown) => attempted.has(key(url));
  for (const rid of iterate(item(link, "referenceIds"))) {
    const binding = pget(item(job, "bindings"), rid);
    const candidates: Obj[] = [];
    for (const c of lookupCandidates(state)) if (same(item(c, "jobId"), item(job, "id")) && same(item(c, "referenceId"), rid)) candidates.push(c);
    const pool = [...iterate(pget(job, "inheritedCandidates", [])), ...lookupCandidates(state)];
    let candidate: Obj | null = pool.find(c => truthy(binding) && same(item(c, "id"), item(binding, "candidateId"))) ?? null;
    const sources = iterate(item(state, "sources")).filter(p => truthy(binding) && same(item(p, "candidateId"), item(binding, "candidateId")));
    const matched = truthy(binding) ? pyIn(item(binding, "status"), ["machine_match", "reviewer_selected"]) : binding;
    const full = truthy(matched) ? sources.some(p => pyIn(item(p, "kind"), ["fulltext", "uploaded_pdf"])) : matched;
    const override = pget(pget(job, "scopeOverrides", {}), item(link, "id"));
    const ready = truthy(full) || truthy(matched) && truthy(sources) && truthy(override);
    let actions: Obj[] = [];
    if (!ready || pyIn(rid, force)) {
      if (!truthy(candidate) && truthy(candidates)) candidate = candidates[0];
      if (truthy(candidate)) {
        let plan = sourcePlan(candidate);
        if (truthy(binding) && same(item(binding, "status"), "needs_confirmation")) plan = plan.filter(p => same(item(p, "kind"), "pubmed-record"));
        if (!truthy(binding)) {
          actions.push({ tool: "get_reference_sources", arguments: { candidateId: item(candidate, "id") }, kind: "bind_candidate" });
        } else {
          for (const p of plan) if (!tried(item(p, "url"))) actions.push({ tool: "get_reference_sources", arguments: { candidateId: item(candidate, "id") }, ...route(p) });
          // Another independently matched candidate may already contain
          // a PMCID even when the selected candidate's enrichment URL
          // was consumed as metadata. Do not refetch or merge records.
          for (const alternate of alternateSources(state, job, candidate!)) {
            for (const p of sourcePlan(alternate)) {
              if (tried(item(p, "url")) || !pyIn(item(p, "kind"), ["fulltext", "pubmed-record"])) continue;
              actions.push({ tool: "get_reference_sources", arguments: { candidateId: item(alternate, "id") }, ...route(p),
                alternateFor: item(candidate, "id"), identityCheck: "independent_machine_match", versionEquivalence: "not_verified" });
            }
          }
          // The next tool on an alternate with a PMCID fetches its
          // body first. Present those useful paths before OA locations.
          actions = actions.map((a, i) => [Number(!same(pget(a, "kind"), "fulltext")), i, a] as const).sort((x, y) => x[0] - y[0] || x[1] - y[1]).map(x => x[2]);
          const unique = new Map<unknown, Obj>();
          for (const action of actions) if (!unique.has(key(item(action, "url")))) unique.set(key(item(action, "url")), action);
          actions = [...unique.values()];
        }
      } else if (!ready) {
        const lookups = iterate(item(state, "lookups")).filter(q => same(item(q, "jobId"), item(job, "id"))
          && same(pget(item(q, "request"), "referenceId"), rid) && same(item(item(q, "request"), "kind"), "metadata"));
        const fields = lookups.length ? item(item(lookups[lookups.length - 1], "request"), "fields") : { title: "", author: "", year: "" };
        const args: Obj = { referenceId: rid };
        for (const k of ["title", "author", "year"]) args[k] = item(fields, k);
        const entry = first(iterate(item(job, "entries")), e => same(item(e, "reference_id"), rid));
        let plan: Obj[];
        try { plan = plans(entry, args); } catch (e) {
          if (!(e instanceof ReviewError)) throw e;
          plan = [];
        }
        for (const p of plan) if (!tried(item(p, "url"))) actions.push({ tool: "resolve_reference", arguments: args, ...route(p) });
        if (!lookups.length && !actions.length) actions.push({ tool: "resolve_reference", referenceId: rid, needsBibliographicFields: true });
      }
    }
    const ids = candidates.map(c => item(c, "id"));
    if (truthy(candidate)) ids.push(item(candidate, "id"));
    rows.push({
      referenceId: rid,
      binding: fresh(binding),
      candidateIds: [...pySet(ids).values()],
      sources: sources.map(p => ({ id: pget(p, "id"), kind: pget(p, "kind"), version: pget(p, "version") })),
      ready,
      scopeOverride: override,
      remainingActions: actions,
    });
  }
  const networkLeft = Math.max(0, minus(item(job, "networkLimit"), item(job, "networkCount")));
  return {
    references: rows,
    networkRemaining: networkLeft,
    nextActions: rows.flatMap(row => row.remainingActions.filter((a: Obj) => networkLeft || same(pget(a, "kind"), "bind_candidate"))),
  };
}

const REASONS: Record<string, string> = {
  identity: "인용 문헌의 동일성을 확정하지 못해 내용 대조를 진행하지 않았습니다.",
  fulltext: "허용된 고정 API 경로에서 검토에 필요한 전문을 확보하지 못했습니다.",
  materials: "추가 구절·표·자료가 필요하지만 자동으로 확보할 허용 경로가 남지 않았습니다.",
  network_limit: "승인된 학술 API 작업 한도에 도달했습니다. 실패한 URL은 재시도하지 않습니다.",
  budget: "승인된 모델 실행 한도에 도달했습니다. 기존 예산과 사용량은 그대로 보존했습니다.",
};

/** len(v) */
function len(v: unknown): number {
  if (Array.isArray(v)) return v.length;
  if (typeof v === "string") return [...v].length;
  if (isDict(v)) return Object.keys(v).length;
  throw new PyError("TypeError", `object of type '${typeName(v)}' has no len()`);
}

/** pause(state, job, link, stage, kind=None, need="", summary=""): a checkpoint, kept in the job. */
export function pause(state: Obj, job: Obj, link: Obj | null, stage: unknown, kind: unknown = null, need: unknown = "", summary: unknown = ""): Obj {
  const view = truthy(link) ? progress(state, job, link!)
    : { references: [] as Obj[], networkRemaining: Math.max(0, minus(item(job, "networkLimit"), item(job, "networkCount"))) };
  const blocked = view.references.find((row: Obj) => !row.ready) ?? null;
  if (kind === null) {
    kind = !truthy(view.networkRemaining) ? "network_limit"
      : truthy(blocked) && (!truthy(blocked.binding) || same(item(blocked.binding, "status"), "needs_confirmation")) ? "identity" : "fulltext";
  }
  const id = "checkpoint-" + (len(pget(job, "checkpoints", [])) + 1), linkId = truthy(link) ? item(link, "id") : null;
  if (kind !== null && typeof kind === "object") throw new PyError("TypeError", `unhashable type: '${typeName(kind)}'`);
  if (typeof kind !== "string" || !Object.hasOwn(REASONS, kind)) throw new PyError("KeyError", repr(kind));
  const cp: Obj = {
    id,
    stage,
    linkId,
    kind,
    reason: REASONS[kind],
    need: truthy(need) ? need : kind === "identity" ? "이 후보가 원고에서 인용한 바로 그 문헌인지 확인이 필요합니다."
      : "인용 내용을 대조할 본문·표·구절이 필요합니다. 미확보 내용은 판단하지 않습니다.",
    agentSummary: summary,
    checked: view.references,
    sourceHash: hash(item(state, "sources")),
    status: "open",
    actions: [
      ...(kind === "budget" ? ["new_task", "stop"] : ["provide_pdf", "defer"]),
      ...(kind === "identity" ? ["confirm_identity"] : []),
      ...(truthy(view.references) && view.references.every((row: Obj) => truthy(row.sources) && truthy(row.binding)
        && pyIn(item(row.binding, "status"), ["machine_match", "reviewer_selected"])) && kind !== "budget" ? ["use_available"] : []),
    ],
  };
  if (!Object.hasOwn(job, "checkpoints")) job.checkpoints = [];
  job.checkpoints.push(cp);
  job.checkpoint = cp;
  job.status = "awaiting_user";
  return cp;
}

/** zip(a, b, strict=True) read by any(test(x, y)): a length difference is reached only if no pair passes. */
function anyPair(a: unknown[], b: unknown[], test: (x: any, y: any) => boolean): boolean {
  for (let i = 0; ; i++) {
    if (i >= a.length) {
      if (i < b.length) throw new PyError("ValueError", "zip() argument 2 is longer than argument 1");
      return false;
    }
    if (i >= b.length) throw new PyError("ValueError", "zip() argument 2 is shorter than argument 1");
    if (test(a[i], b[i])) return true;
  }
}

export function resume(job: Obj, state: Obj, checkpointId: unknown): Obj {
  const cp = pget(job, "checkpoint");
  if (!same(pget(job, "flow"), FLOW) || !same(item(job, "status"), "awaiting_user") || !truthy(cp) || !same(item(cp, "id"), checkpointId)) {
    throw new ReviewError("Checkpoint unavailable/changed; old or failed jobs cannot restart");
  }
  if (same(item(cp, "kind"), "budget")) throw new ReviewError("Budget exhausted; a separately approved new task is required");
  const link = first(iterate(item(job, "links")), row => same(item(row, "id"), item(cp, "linkId")));
  const view = progress(state, job, link);
  const checked = iterate(item(cp, "checked"));
  const changed = pyIn(pget(cp, "resolution"), ["defer", "use_available"])
    || anyPair(view.references, checked, (row, old) => !same(row.sources, item(old, "sources")))
    || anyPair(view.references, checked, (row, old) => !same(row.binding, item(old, "binding")));
  if (!changed) throw new ReviewError("Provide materials, confirm identity, or explicitly defer first");
  cp.status = "resumed";
  Object.assign(first(iterate(item(job, "checkpoints")), row => same(item(row, "id"), item(cp, "id"))), cp);
  job.status = "running";
  delete job.checkpoint;
  // Preparation is revisited, but attempted URLs and all saved observations remain.
  job.prepared = iterate(item(job, "prepared")).filter(lid => !same(lid, item(link, "id")));
  return job;
}

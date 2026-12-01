/**
 * core/src/crp_core/reference_raw.py: bounded reading of registered raw replies. No I/O,
 * projection or semantic verdicts. Offsets and lengths are code points into the saved body.
 */
import { createHash } from "node:crypto";
import { CorrectableToolInput, ReviewError } from "./errors.ts";
import { hash } from "./reference-review.ts";
import { cpFind, cpLength, cpSlice } from "./compat/text.ts";
import { IDENT, obj } from "./web-review.ts";
import { dget, find, fresh, get, isDict, iter, key, need, pySet, same, truthy, wellFormed } from "./python-values.ts";

type Obj = Record<string, any>;

export const TOOLS: Obj[] = [
  {
    name: "read_scholarly_response",
    description: "Read an exact character page of a saved API JSON/XML reply, not a new lookup. "
      + "offset/length count Unicode characters. Follow next until needed fields are read. "
      + "Raw reads are not registered body-evidence reads.",
    parameters: obj({
      lookupId: IDENT,
      offset: { type: "integer", minimum: 0 },
      length: { type: "integer", minimum: 1, maximum: 16000 },
    }),
  },
  {
    name: "search_scholarly_response",
    description: "Locate literal text in a saved raw response; returns exact offsets and snippets. "
      + "Local only, no new network search or source-read credit.",
    parameters: obj({
      lookupId: IDENT,
      query: { type: "string", minLength: 1, maxLength: 200 },
      after: { type: "integer", minimum: 0 },
    }),
  },
];

/** The lookups this job's citation may read: owned by the job or a bound candidate, for a cited reference. */
export function scopedRecords(state: Obj, job: Obj, link: Obj): Obj[] {
  const rids = pySet(iter(need(link, "referenceIds")));
  const bindings = need(job, "bindings");
  if (!isDict(bindings)) throw new TypeError("object has no attribute 'items'");
  const selected = pySet(Object.entries(bindings).filter(([rid]) => rids.has(rid)).map(([, b]) => need(b, "candidateId")));
  const rows: Obj[] = [];
  for (const row of iter(need(state, "lookups")) as Obj[]) {
    const req = need(row, "request");
    const candidateIds = pySet(iter(dget(row, "candidates", [])).map((c: Obj) => need(c, "id")));
    let rid = dget(req, "referenceId");
    if (!truthy(rid)) {
      let candidate: Obj | null = null;
      search: for (const lookup of iter(need(state, "lookups")) as Obj[]) {
        for (const c of iter(dget(lookup, "candidates", [])) as Obj[]) {
          if (same(need(c, "id"), dget(req, "candidateId"))) { candidate = c; break search; }
        }
      }
      rid = candidate === null ? null : need(candidate, "referenceId");
    }
    const owned = same(need(row, "jobId"), need(job, "id"))
      || [...selected.keys()].some(k => candidateIds.has(k))
      || selected.has(key(dget(req, "candidateId")));
    if (owned && rids.has(key(rid)) && Object.hasOwn(row, "response")) rows.push(row);
  }
  return rows;
}

export function catalog(state: Obj, job: Obj, link: Obj): Obj[] {
  return scopedRecords(state, job, link).map(row => ({
    lookupId: need(row, "id"),
    provider: need(need(row, "request"), "provider"),
    kind: need(row.request, "kind"),
    status: need(row, "status"),
    sha256: dget(need(row, "response"), "sha256"),
    contentType: dget(row.response, "contentType"),
  }));
}

export function authorize(state: Obj, job: Obj, link: Obj, name: unknown, params: any): Obj {
  const spec = find(TOOLS, s => same(s.name, name));
  const expected = spec ? Object.keys(spec.parameters.properties) : [];
  if (!spec) throw new ReviewError("Invalid raw response tool arguments");
  const keys = pySet(iter(params));
  if (keys.size !== expected.length || expected.some(k => !keys.has(k))) throw new ReviewError("Invalid raw response tool arguments");
  if (!isDict(params)) throw new TypeError("list indices must be integers or slices, not str");
  for (const [k, schema] of Object.entries(spec.parameters.properties) as [string, Obj][]) {
    const value = params[k];
    if (schema.type === "integer") {
      // type(value) is int: a bool is not one.
      if (typeof value !== "number" || !Number.isInteger(value) || value < schema.minimum || value > get(schema, "maximum", 10 ** 9)) {
        throw new ReviewError("Raw response offsets and lengths must be bounded integers");
      }
    } else if (typeof value !== "string" || !(get(schema, "minLength", 1) <= cpLength(value) && cpLength(value) <= get(schema, "maxLength", 200))) {
      throw new ReviewError("Invalid raw response identifier or query");
    }
  }
  const scoped = scopedRecords(state, job, link);
  const row = find(scoped, r => same(need(r, "id"), params.lookupId));
  if (row === null) {
    // A read with a wrong id is corrected by naming the responses this task may read.
    throw new CorrectableToolInput("Raw response is outside this citation task",
      { lookupId: params.lookupId, lookupIds: scoped.map(r => need(r, "id")) });
  }
  return row;
}

/** A Python int, float or bool in arithmetic and comparisons; anything else is a TypeError. */
function num(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return Number(v);
  throw new TypeError("'>' not supported between instances");
}
/** A slice index or str.find start: an int or a bool. */
function index(v: number): number {
  if (!Number.isInteger(v)) throw new TypeError("slice indices must be integers or None or have an __index__ method");
  return v;
}
/** body.find(sub, start) with Python's negative start. */
function pyFind(body: string, total: number, sub: unknown, start: number): number {
  if (typeof sub !== "string") throw new TypeError("must be str");
  start = index(start);
  if (start < 0) start = Math.max(0, total + start);
  return start > total ? -1 : cpFind(body, sub, start);
}

export function readResponse(record: Obj, name: unknown, params: any, response: any): [Obj, Obj] {
  if (!isDict(response) || typeof get(response, "body") !== "string") throw new ReviewError("Saved raw response is missing");
  const metadata = Object.fromEntries(Object.entries(response).filter(([k]) => k !== "body"));
  if (hash(metadata) !== hash(need(record, "response"))) throw new ReviewError("Saved raw response envelope changed");
  const body: string = response.body;
  if (!wellFormed(body)) throw new Error("'utf-8' codec can't encode character: surrogates not allowed");
  const digest = createHash("sha256").update(body, "utf8").digest("hex");
  let expected = dget(record, "bodySha256");
  if (!truthy(expected)) expected = dget(record.response, "sha256");
  if (!truthy(expected) || !same(expected, digest)) throw new ReviewError("Saved raw response body hash changed or is unavailable");
  const total = cpLength(body);
  const result: Obj = { lookupId: need(record, "id"), bodySha256: digest, total, offsetUnit: "Unicode characters", bodyReadCredit: false };
  if (name === "read_scholarly_response") {
    const start = need(params, "offset");
    if (num(start) > total) throw new ReviewError("Raw response offset exceeds its length");
    const sum = num(start) + num(need(params, "length"));
    const end = total < sum ? total : sum;
    const text = cpSlice(body, index(num(start)), index(end));
    Object.assign(result, { offset: start, end, text, next: end < total ? end : null });
  } else {
    let pos = need(params, "after");
    const hits: Obj[] = [];
    if (num(pos) > total) throw new ReviewError("Raw search offset exceeds its length");
    const query = need(params, "query");
    while (hits.length < 10) {
      const start = pyFind(body, total, query, num(pos));
      if (start < 0) break;
      const end = start + cpLength(query);
      const lo = Math.max(0, start - 100), hi = Math.min(total, end + 100);
      hits.push({ offset: start, end, snippetOffset: lo, text: cpSlice(body, lo, hi) });
      pos = end;
    }
    Object.assign(result, { matches: hits, next: pyFind(body, total, query, num(pos)) >= 0 ? pos : null });
  }
  const receipt = { lookupId: record.id, bodySha256: digest, tool: name, arguments: fresh(params), bodyReadCredit: false };
  return [result, receipt];
}

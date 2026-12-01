/**
 * core/src/crp_core/reference_integrity.py: bounded bibliographic identity checks. Never infer
 * nonexistence from a failed search.
 *
 * No model, manuscript interpretation, filesystem writes or implicit network transport. The
 * caller supplies the production fixed-API transport (or frozen genuine replies) explicitly; it
 * may answer at once or with a promise, so `audit` is async.
 */
import { createHash } from "node:crypto";
import { ReviewError } from "./errors.ts";
import { DOI } from "./references.ts";
import { PyError, auditError, encodable, doi, fields as bibliographicFields, item, iterate, join, norm, normalize, pget, plans, pyIn, typeName } from "./scholarly.ts";
import { cpLength } from "./compat/text.ts";
import { key, same, truthy } from "./python-values.ts";

type Obj = Record<string, any>;

/** Typography normalization only, not a Korean semantic/lexical audit. */
export function titleKey(text: unknown): string {
  if (typeof text !== "string") throw new PyError("TypeError", `normalize() argument 2 must be str, not ${typeName(text)}`);
  return norm(text.normalize("NFKC"));
}

/** Report observable conflicts, not a verdict that a paper was fabricated. */
export function compareIdentity(fields: Obj, records: unknown, observations: unknown = []): Obj {
  const wanted = doi(pget(fields, "doi"));
  const title = titleKey(pget(fields, "title", ""));
  const rows = iterate(records);
  const direct = rows.filter(r => wanted && same(pget(r, "queriedDoi"), wanted) && doi(pget(r, "doi")) === wanted);
  const exact = rows.filter(r => title && titleKey(item(r, "title")) === title);
  const matches = exact.filter(r => wanted && doi(pget(r, "doi")) === wanted);
  const different = exact.filter(r => truthy(pget(r, "doi")) && doi(item(r, "doi")) !== wanted);
  let status: string;
  if (matches.length) status = "identity_consistent";
  else if (direct.length && different.length) status = "identifier_title_conflict";
  else if (direct.length) status = "metadata_difference";
  else if (wanted && different.length) status = "identifier_unresolved";
  else if (!wanted && exact.length) {
    const identities = new Set(exact.map(r => key(doi(pget(r, "doi")) || item(r, "identifier"))));
    status = identities.size === 1 ? "title_candidate" : "ambiguous";
  } else status = "unresolved";
  const facts = rows.map(r => {
    const fact: Obj = {};
    for (const k of ["provider", "identifier", "doi", "title", "year", "authors"]) fact[k] = pget(r, k);
    return fact;
  });
  const verified = matches.length ? ["doi", "title"] : [];
  // A matching title/DOI does not validate authors, dates, study results or citation use.
  return {
    status, claimed: { ...fields }, records: facts,
    verifiedFields: verified,
    unverifiedFields: ["title", "author", "year"].filter(k => !verified.includes(k)),
    observations: [...iterate(observations)], fabricationProven: false,
    scope: "bibliographic_identity_only",
  };
}

export type Transport = (request: Obj) => Obj | Promise<Obj>;

/**
 * IntegrityAudit: DOI first, at most two direct + two title paths, shared per-batch URL cache.
 * Missing/failed responses are cached too: duplicates never trigger automatic retries. The
 * request cap counts unique attempted transports, not references or cache hits.
 */
export class IntegrityAudit {
  readonly cache = new Map<string, Obj>();
  requests = 0;
  cacheHits = 0;
  readonly maxRequests: number;
  constructor(readonly transport: Transport, maxRequests: unknown = 40) {
    if (typeof transport !== "function" || typeof maxRequests !== "number" || !Number.isInteger(maxRequests) || !(maxRequests >= 0 && maxRequests <= 100)) {
      throw new ReviewError("Explicit fixed scholarly transport and finite request cap required");
    }
    this.maxRequests = maxRequests;
  }

  /** _lookup */
  async lookup(request: Obj): Promise<Obj> {
    const provider = item(request, "provider"), url = item(request, "url");
    const slot = JSON.stringify([key(provider), key(url)]);
    if (this.cache.has(slot)) {
      this.cacheHits += 1;
      return this.cache.get(slot)!;
    }
    if (this.requests >= this.maxRequests) return { outcome: "budget_exhausted", records: [] };
    this.requests += 1;
    this.cache.set(slot, { provider, url, outcome: "interrupted", records: [] });
    const response = await this.transport(request);
    const row: Obj = { provider: item(request, "provider"), url: item(request, "url"), outcome: item(response, "outcome"), status: pget(response, "status"), records: [] };
    if (pget(response, "body") !== null) {
      const body = response.body;
      if (typeof body !== "string") throw new PyError("AttributeError", `'${typeName(body)}' object has no attribute 'encode'`);
      encodable(body);
      row.bodySha256 = createHash("sha256").update(body, "utf8").digest("hex");
    }
    if (same(item(response, "outcome"), "complete")) {
      try {
        const records: Obj[] = [];
        for (const r of normalize(item(request, "provider"), item(response, "body"))) records.push({ ...r, queriedDoi: pget(item(request, "fields"), "doi", "") });
        row.records = records;
      } catch (e) {
        if (!auditError(e)) throw e;
        Object.assign(row, { outcome: "response_contract_error", error: (e as Error).message });
      }
    }
    this.cache.set(slot, row);
    return row;
  }

  async audit(entry: Obj, params: Obj): Promise<Obj> {
    const fields = bibliographicFields(entry, params);
    if (fields.doi && !DOI.fullmatch(fields.doi)) return { ...compareIdentity(fields, []), status: "invalid_identifier", newRequests: 0, cacheHits: 0 };
    const start = this.requests, hits = this.cacheHits;
    const records: Obj[] = [], observations: Obj[] = [];
    const seen = new Set<string>();
    const query = async (plan: Obj[]): Promise<Obj | null> => {
      let result: Obj | null = null;
      for (const req of plan) {
        const reply = await this.lookup(req);
        const observation: Obj = {};
        for (const [k, v] of Object.entries(reply)) if (k !== "records") observation[k] = v;
        observations.push(observation);
        for (const row of iterate(item(reply, "records"))) {
          const identity = JSON.stringify([key(item(row, "provider")), key(item(row, "identifier")), key(item(row, "title"))]);
          if (!seen.has(identity)) {
            records.push(row);
            seen.add(identity);
          }
        }
        result = compareIdentity(fields, records, observations);
        if (pyIn(result.status, ["identity_consistent", "identifier_title_conflict"])) break;
      }
      return result;
    };
    // Registration agency first; another fixed index is a recovery/cross-check, not
    // independent evidence about the study's substantive conclusions.
    const direct = plans(entry, params).filter(p => pyIn(item(p, "provider"), ["crossref", "datacite", "europepmc"])).slice(0, 2);
    let result = fields.doi ? await query(direct) : null;
    if ((!truthy(result) || result!.status !== "identity_consistent") && cpLength(fields.title) >= 5) {
      // Only bibliography-derived public fields, never surrounding manuscript text.
      const titleEntry = { reference_id: item(entry, "reference_id"), dois: [], text: join(" ", ["title", "author", "year"].map(k => fields[k])) };
      const fallback = plans(titleEntry, params).filter(p => pyIn(item(p, "provider"), ["crossref", "europepmc"])).slice(0, 2);
      result = await query(fallback);
    }
    return { ...(truthy(result) ? result! : compareIdentity(fields, records, observations)), newRequests: this.requests - start, cacheHits: this.cacheHits - hits };
  }
}

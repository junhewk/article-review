import assert from "node:assert/strict";
import { test } from "node:test";
import { citationChecks } from "./citation-checks.ts";
import { referenceStart, referenceLookupPrepare, referenceLookupResult } from "./reference-review.ts";

type Obj = Record<string, any>;
function fixture(entry = "[1] Smith A. (2020). Registered example. https://doi.org/10.5555/example") {
  const document = { sha256: "synthetic-citation-checks", segments: ["A claim [1] and missing citation [3].", "References", entry, "[2] Jones B. (2021). Other source."].map((text, i) =>
    ({ segment_id: `s${i}`, kind: i === 1 ? "heading" : "paragraph", locator: `p${i}`, text })) };
  let state = referenceStart(document);
  const prepare = (provider = "crossref") => {
    state = referenceLookupPrepare(document, state, "ref-0001", provider); return state.lookups.at(-1);
  };
  const record = (fields: Obj = {}) => {
    const lookup = prepare();
    state = referenceLookupResult(document, state, lookup.id, lookup.url, "Explicit approval of this synthetic metadata URL", { message: {
      DOI: "10.5555/example", title: ["Registered example"], author: [{ given: "A", family: "Smith" }], published: { "date-parts": [[2020]] }, ...fields,
    } });
  };
  return { document, prepare, record, state: () => state, report: () => citationChecks(document, state) };
}

test("mechanical and basic reports are pure, read-only, model-free projections", () => {
  const f = fixture(), before = structuredClone(f.state()), original = globalThis.fetch;
  globalThis.fetch = async () => { throw Error("No network allowed"); };
  try {
    const r = f.report();
    assert.deepEqual(f.state(), before);
    assert.equal(r.mechanical.modelCalls, 0); assert.equal(r.mechanical.networkRequests, 0);
    assert.ok(r.mechanical.issues.length > 0);
    assert.equal(r.basic.entries[0].status, "not_checked");
    assert.equal(r.basic.modelCalls, 0); assert.equal(r.basic.fulltextFetch, false);
    assert.equal(r.deep.experimental, true); assert.equal(r.deep.requiresExplicitSelection, true);
    assert.match(r.deep.fulltextLimitations, /Full-text retrieval has limitations/);
    assert.throws(() => citationChecks({ ...f.document, sha256: "changed" }, f.state()), /changed/);
  } finally { globalThis.fetch = original; }
});

test("basic record agreement does not confirm identities, source content or citation support", () => {
  const f = fixture(); f.record();
  const r = f.report().basic.entries[0], c = r.candidates[0];
  assert.equal(r.status, "matching_record"); assert.equal(c.recordFound, true);
  assert.deepEqual(c.verifiedFields, ["doi", "title"]);
  assert.ok(c.unverifiedFields.includes("citation_support"));
  assert.equal(r.fabricationProven, false); assert.equal(f.state().identities.length, 0);
  assert.equal(f.state().assessments.length, 0); assert.equal(f.state().links.length, 0);
});

test("DOI alone, author disagreement, year disagreement and wrong identifiers do not become matching records", () => {
  for (const fields of [{ title: ["Different source"] }, { author: [{ family: "Jones" }] }, { published: { "date-parts": [[2021]] } }, { DOI: "10.5555/other" }]) {
    const f = fixture(); f.record(fields);
    assert.notEqual(f.report().basic.entries[0].status, "matching_record");
    assert.deepEqual(f.report().basic.entries[0].candidates[0].verifiedFields, []);
  }
});

test("records without a cited DOI need title, author overlap and year; missing fields stay unestablished", () => {
  for (const fields of [{}, { author: [] }, { published: null }]) {
    const f = fixture("[1] Smith A. (2020). Registered example."); f.record(fields);
    assert.equal(f.report().basic.entries[0].status, Object.keys(fields).length ? "candidate_only" : "matching_record");
  }
});

test("failed and empty lookup replies remain unresolved, never fabricated; pending is not an attempt", () => {
  for (const failed of [false, true]) {
    const f = fixture(), l = f.prepare();
    assert.equal(f.report().basic.entries[0].status, "not_checked");
    const state = referenceLookupResult(f.document, f.state(), l.id, l.url, "Approved exact URL", { message: { items: [] } }, failed ? "Unavailable" : null);
    const r = citationChecks(f.document, state).basic.entries[0];
    assert.equal(r.status, "unresolved"); assert.equal(r.fabricationProven, false);
  }
});

test("multiple possible works and provisional bibliography boundaries are not certified", () => {
  const f = fixture("[1] Smith A. (2020). Registered example."); f.record(); f.record({ DOI: "10.5555/other" });
  assert.equal(f.report().basic.entries[0].status, "ambiguous");
  const state = structuredClone(f.state()); state.entries[0].boundaryUnverified = true;
  const report = citationChecks(f.document, state);
  assert.equal(report.mechanical.provisionalEntries, 1);
  assert.notEqual(report.basic.entries[0].status, "matching_record");
});

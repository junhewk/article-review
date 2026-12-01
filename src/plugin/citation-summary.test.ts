/** The citation check's lines name a retraction or concern on the record bound to a cited work. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { summary } from "./citation-summary.ts";

test("a bound record's retraction or concern follows the link's outcome", () => {
  const job = { id: "job-1", status: "running", indexFinished: true, prepared: ["l1", "l2"], assessments: [], uncheckedLinks: [], deferredLinks: [],
    links: [{ id: "l1", referenceIds: ["ref-0001", "ref-0002"], claim: { quote: "Markings help [1, 2]." } },
      { id: "l2", referenceIds: ["ref-0003"], claim: { quote: "Aids differ [3]." } }],
    bindings: { "ref-0001": { candidateId: "c1" }, "ref-0002": { candidateId: "c2" }, "ref-0003": { candidateId: "c3" } } };
  const state = { jobs: [job], lookups: [{ candidates: [
    { id: "c1", notices: [{ kind: "retraction", type: "retraction", self: false }, { kind: "correction", type: "erratum", self: false }] },
    { id: "c2", notices: [{ kind: "concern", type: "expression_of_concern", self: false }] },
    { id: "c3", notices: [{ kind: "retraction", type: "retraction", self: true }] }] }] };
  const lines = summary(state, "job-1", "en", "/r.md").split("\n").filter(l => l.startsWith("- "));
  assert.deepEqual(lines, ["- l1 [R1, R2] “Markings help [1, 2].” → not compared yet · R1 retracted · R1 corrected · R2 expression of concern",
    "- l2 [R3] “Aids differ [3].” → not compared yet"]);
});

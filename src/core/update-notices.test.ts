/** Retraction, concern and correction notices read from Crossref and OpenAlex records (update-notices.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeNotices, updateNotices } from "./update-notices.ts";

test("Crossref updated-by and update-to, OpenAlex is_retracted; one notice from two sources is one notice", () => {
  const work = { DOI: "10.1000/work", "updated-by": [
    { type: "retraction", DOI: "10.1000/RETRACTION", source: "publisher", updated: { "date-parts": [[2021, 3, 2]] } },
    { type: "retraction", DOI: "10.1000/retraction", source: "retraction-watch", "record-id": 123 },
    { type: "correction", DOI: "10.1000/fix", source: "publisher", updated: { "date-time": "2019-01-05T00:00:00Z" } },
    { type: "Expression of Concern", DOI: "10.1000/eoc", source: "publisher" },
    { type: "new_version", DOI: "10.1000/v2", source: "publisher" },
  ] };
  assert.deepEqual(updateNotices("crossref", work), [
    { kind: "retraction", type: "retraction", doi: "10.1000/retraction", sources: ["publisher", "retraction-watch"], date: "2021-03-02", self: false },
    { kind: "concern", type: "expression_of_concern", doi: "10.1000/eoc", sources: ["publisher"], date: null, self: false },
    { kind: "correction", type: "correction", doi: "10.1000/fix", sources: ["publisher"], date: "2019-01-05", self: false },
  ]);
  assert.deepEqual(updateNotices("crossref", { "update-to": [{ type: "retraction", DOI: "10.1000/work", source: "publisher" }] }),
    [{ kind: "retraction", type: "retraction", doi: "10.1000/work", sources: ["publisher"], date: null, self: true }], "the record is itself a notice");
  assert.deepEqual(updateNotices("openalex", { is_retracted: true }).map(n => [n.kind, n.sources]), [["retraction", ["openalex"]]]);
  assert.deepEqual([updateNotices("openalex", { is_retracted: false }), updateNotices("crossref", { "updated-by": "x" }), updateNotices("crossref", null)], [[], [], []]);
  const merged = mergeNotices([updateNotices("crossref", work), updateNotices("openalex", { is_retracted: true })]);
  assert.deepEqual(merged.map(n => n.type), ["retraction", "retraction", "expression_of_concern", "correction"]);
});

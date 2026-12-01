import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { setLookupFetch, type Fetch } from "../core/reference-review.ts";
import { ToolError } from "./common.ts";
import { allowedUrl } from "./network.ts";
import { Server } from "./server.ts";

const MANUSCRIPT = [
  "# Synthetic road safety note",
  "Road markings help navigation [1]. Navigation aids differ by setting [2]. A later claim cites a missing entry [3].",
  "## References",
  "[1] Smith J. Road markings. Test Journal. 2020;1:1-3. doi:10.1234/test-one",
  "[2] Jones K. Navigation. Test Journal. 2021;2:4-6. doi:10.1234/test-two",
].join("\n\n");

const requests: string[] = [];
const refuse = (async () => { throw new Error("network use in a test"); }) as unknown as Fetch;
setLookupFetch(refuse);
after(() => setLookupFetch(null));
const crossref = (doi: string, title: string, family: string, year: number) => (async (url: string) => {
  requests.push(String(url));
  return new Response(JSON.stringify({ message: { DOI: doi, title: [title], author: [{ given: "J", family }], published: { "date-parts": [[year]] } } }),
    { status: 200, headers: { "content-type": "application/json" } });
}) as unknown as Fetch;

function setup(t: { after: (fn: () => void) => void }) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articlereviewer-references-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "note.md");
  fs.writeFileSync(file, MANUSCRIPT);
  return { file, server: new Server({ cwd: root }) };
}
const rejected = async (promise: Promise<unknown>) => {
  try { await promise; } catch (error) { assert.ok(error instanceof ToolError, String(error)); return error.payload; }
  assert.fail("expected a rejection");
};

test("references_check parses the bibliography and reports local issues without any request", async t => {
  const { file, server } = setup(t);
  const { work_dir } = await server.call("open_source", { path: file });
  const report = await server.call("references_check", { work_dir });
  assert.equal(report.referenceCount, 2);
  assert.deepEqual(report.entries.map((e: any) => [e.referenceId, e.status]), [["ref-0001", "not_checked"], ["ref-0002", "not_checked"]]);
  assert.ok(report.issues.some((i: any) => i.kind === "citation_without_reference"));
  const md = fs.readFileSync(report.outputs.markdown, "utf8");
  assert.match(md, /# Reference checks: note\.md/);
  assert.match(md, /In-text citation \[3\] has no detected bibliography entry/);
  assert.equal(fs.statSync(report.outputs.json).mode & 0o077, 0);
});

test("a lookup fetches the exact URL built from the entry, can be repeated, and an identity can be recorded", async t => {
  const { file, server } = setup(t);
  const { work_dir } = await server.call("open_source", { path: file });
  setLookupFetch(crossref("10.1234/test-one", "Road markings", "Smith", 2020));
  t.after(() => setLookupFetch(refuse));
  const first = await server.call("references_lookup", { work_dir, reference_id: "ref-0001" });
  assert.equal(first.lookup.status, "complete");
  assert.equal(first.lookup.url, "https://api.crossref.org/works/10.1234%2Ftest-one");
  assert.equal(requests.at(-1), first.lookup.url);
  assert.equal(first.entryStatus, "matching_record");
  assert.equal(first.candidates[0].doi, "10.1234/test-one");
  const again = await server.call("references_lookup", { work_dir, reference_id: "ref-0001" });
  assert.equal(again.lookup.id, "lookup-2");
  const chosen = await server.call("references_choose_identity", { work_dir, reference_id: "ref-0001", lookup_id: "lookup-1",
    candidate_key: first.candidates[0].key, reason: "Title, DOI and author match the entry." });
  assert.equal(chosen.recorded, true);
  setLookupFetch(refuse);
  const failed = await server.call("references_lookup", { work_dir, reference_id: "ref-0002", provider: "openalex" });
  assert.equal(failed.lookup.status, "failed");
  assert.equal(failed.entryStatus, "unresolved", "a failed lookup is unresolved, not proof of a missing work");
  const report = await server.call("references_check", { work_dir });
  assert.deepEqual(report.entries.map((e: any) => e.status), ["matching_record", "unresolved"]);
  assert.match((await rejected(server.call("references_lookup", { work_dir, reference_id: "ref-0009" }))).error, /Unknown reference/);
  assert.match((await rejected(server.call("references_lookup", { work_dir, reference_id: "ref-0001", provider: "pubmed" }))).error, /\$\.provider/);
});

test("the network guard admits only HTTPS to the fixed scholarly hosts", () => {
  assert.ok(allowedUrl("https://api.crossref.org/works/10.1234%2Fx"));
  assert.ok(allowedUrl("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed"));
  for (const url of ["http://api.crossref.org/works/x", "https://example.org/x", "https://api.crossref.org.evil.test/x",
    "https://127.0.0.1/private", "file:///etc/passwd", "not a url"]) assert.equal(allowedUrl(url), false, url);
});

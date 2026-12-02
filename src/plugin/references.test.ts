import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { setLookupFetch, type Fetch } from "../core/reference-review.ts";
import { ToolError } from "./common.ts";
import { allowedUrl, politeFetch } from "./network.ts";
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
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "article-review-references-")));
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
  const report = await server.call("references_check", { work_dir, language: "ko" });
  assert.equal(report.referenceCount, 2);
  assert.deepEqual(report.entries.map((e: any) => [e.referenceId, e.status]), [["ref-0001", "not_checked"], ["ref-0002", "not_checked"]]);
  assert.ok(report.issues.some((i: any) => i.kind === "citation_without_reference"));
  const md = fs.readFileSync(report.outputs.markdown, "utf8");
  assert.match(md, /^# 참고문헌 점검: note\.md/, "Korean when asked");
  assert.match(md, /- 본문 인용에 해당하는 항목 없음: 3\n/);
  assert.match(md, /- \*\*R1\*\* \[조회 안 함\] Smith J\. Road markings/);
  assert.equal(report.summary, ["**참고문헌 점검** (2개 · 인용 방식 번호식 · 파싱 신뢰도 높음)", "",
    "형식 문제 1건\n- 본문 인용에 해당하는 항목 없음: 3", "", "서지 조회 전 (항목 2개)", "",
    `전체(항목 원문, 조회 기록, 한계): ${report.outputs.markdown}`].join("\n"));
  assert.match(report.show, /exactly as written/);
  const english = await server.call("references_check", { work_dir, language: "en" });
  assert.match(english.summary, /^\*\*Reference check\*\* \(2 references · citation style numbered · parse confidence high\)\n\n1 format issue\n- In-text citation \[3\] has no detected bibliography entry\./);
  assert.match(fs.readFileSync(english.outputs.markdown, "utf8"), /^# Reference check: note\.md/);
  assert.equal(fs.statSync(report.outputs.json).mode & 0o077, 0);
});

test("a looked-up record's retraction is shown first, with its source; the report credits Retraction Watch", async t => {
  const { file, server } = setup(t);
  const { work_dir } = await server.call("open_source", { path: file });
  setLookupFetch((async (url: string) => {
    requests.push(String(url));
    return new Response(JSON.stringify({ message: { DOI: "10.1234/test-one", title: ["Road markings"], author: [{ given: "J", family: "Smith" }],
      published: { "date-parts": [[2020]] }, "updated-by": [{ type: "retraction", DOI: "10.1234/retraction", source: "retraction-watch",
        updated: { "date-parts": [[2022, 5, 1]] } }] } }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as Fetch);
  t.after(() => setLookupFetch(refuse));
  await server.call("references_lookup", { work_dir, reference_id: "ref-0001" });
  const report = await server.call("references_check", { work_dir });
  assert.equal(report.summary.split("\n\n")[1], ["1 retraction, concern or correction notice",
    "- R1 retraction (Retraction Watch · 2022-05-01 · notice 10.1234/retraction): Smith J. Road markings. Test Journal. 2020;1:1-3.…",
    "(checked only in the 1 of 2 entries looked up)"].join("\n"));
  const md = fs.readFileSync(report.outputs.markdown, "utf8");
  assert.match(md, /## Retractions, concerns and corrections\n\n- R1 retraction \(Retraction Watch · 2022-05-01 · notice 10\.1234\/retraction\)/);
  assert.match(md, /- \*\*R1\*\* \[matching\] Smith J\. Road markings[^\n]*\n  - retraction \(Retraction Watch/);
  assert.match(md, /Retraction data: Crossref, including the Retraction Watch Database/);
  const korean = await server.call("references_check", { work_dir, language: "ko" });
  assert.match(korean.summary, /\n\n철회·우려·정정 기록 1건\n- R1 철회 \(Retraction Watch · 2022-05-01 · 공지 10\.1234\/retraction\): /);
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
  // No language was asked for in this folder: English.
  assert.match(report.summary, /\n\n2 looked up: matching 1 · unresolved 1\n- R2 unresolved: Jones K\. Navigation\. Test Journal\. 2021;2:4-6\. doi:10\.1234\/…\n\(a missing record is not proof/);
  assert.equal(report.summary.includes("R1 "), false, "matching entries are counted, not listed");
  assert.match((await rejected(server.call("references_lookup", { work_dir, reference_id: "ref-0009" }))).error, /Unknown reference/);
  assert.match((await rejected(server.call("references_lookup", { work_dir, reference_id: "ref-0001", provider: "pubmed" }))).error, /\$\.provider/);
});

test("a record led by an author the entry does not name (a book review) is a field difference, not a match", async t => {
  const { file, server } = setup(t);
  const { work_dir } = await server.call("open_source", { path: file });
  setLookupFetch((async () => new Response(JSON.stringify({ message: { DOI: "10.1234/test-one", title: ["Road markings"],
    author: [{ given: "Geoffrey", family: "McNicoll" }, { given: "J", family: "Smith" }], published: { "date-parts": [[2020]] } } }),
    { status: 200, headers: { "content-type": "application/json" } })) as unknown as Fetch);
  t.after(() => setLookupFetch(refuse));
  const lookup = await server.call("references_lookup", { work_dir, reference_id: "ref-0001" });
  assert.equal(lookup.entryStatus, "metadata_difference");
  const report = await server.call("references_check", { work_dir });
  assert.match(report.summary, /- R1 field difference \(first author\): Smith J\. Road markings/);
});

test("the network guard admits only HTTPS to the fixed scholarly hosts", () => {
  assert.ok(allowedUrl("https://api.crossref.org/works/10.1234%2Fx"));
  assert.ok(allowedUrl("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed"));
  for (const url of ["http://api.crossref.org/works/x", "https://example.org/x", "https://api.crossref.org.evil.test/x",
    "https://127.0.0.1/private", "file:///etc/passwd", "not a url"]) assert.equal(allowedUrl(url), false, url);
});

test("requests to one host go one at a time; a 429 is retried once after the wait Retry-After asks", async () => {
  let active = 0, most = 0;
  const calls: string[] = [], waits: number[] = [];
  const answers = new Map<string, number[]>([["https://api.crossref.org/a", [429, 200]], ["https://api.crossref.org/b", [429, 429]]]);
  const inner = (async (url: string) => {
    calls.push(url); active++; most = Math.max(most, active);
    await new Promise(r => setTimeout(r, 5));
    active--;
    const status = answers.get(url)?.shift() ?? 200;
    return new Response("{}", { status, headers: status === 429 ? { "retry-after": "3" } : {} });
  }) as unknown as typeof fetch;
  const polite = politeFetch(inner, async ms => { waits.push(ms); });
  const statuses = await Promise.all(["a", "b", "c"].map(x => polite(`https://api.crossref.org/${x}`).then(r => r.status)));
  assert.deepEqual(statuses, [200, 429, 200], "one retry only");
  assert.equal(most, 1, "never two at once to the same host");
  assert.deepEqual(waits, [3000, 3000]);
  assert.deepEqual(calls, ["https://api.crossref.org/a", "https://api.crossref.org/a", "https://api.crossref.org/b",
    "https://api.crossref.org/b", "https://api.crossref.org/c"]);
});

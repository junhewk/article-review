/**
 * Stage 6b against the Python core: reference_candidates (identity bindings and alternates),
 * reference_progress (acquisition views, checkpoints) and reference_integrity (identity
 * comparison and the bounded audit), here and in crp_core.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { oracle, oracleRaw } from "./oracle.ts";
import { CorrectableToolInput, ReviewError } from "./errors.ts";
import { dumps } from "./compat/json.ts";
import { hash } from "./reference-review.ts";
import * as candidates from "./reference-candidates.ts";
import * as progress from "./reference-progress.ts";
import * as integrity from "./reference-integrity.ts";
import { PyError, normalize, plans, sourcePlan } from "./scholarly.ts";
import { fresh } from "./python-values.ts";
import { setPythonSourceOrder } from "./scholarly.ts";

// These replay Python's recorded answers, so its full-text order stands.
before(() => setPythonSourceOrder(true));
after(() => setPythonSourceOrder(false));

type Obj = Record<string, any>;
type Got = { json?: string; error?: string; type?: string; details?: string; kwargs?: string };
const text = (v: unknown) => dumps(v, { ensureAscii: false });

async function mine(run: () => unknown): Promise<Got> {
  try {
    return { json: text(await run()) };
  } catch (e) {
    if (e instanceof CorrectableToolInput) return { error: e.message, type: "CorrectableToolInput", details: text(e.details) };
    if (e instanceof ReviewError) return { error: e.message, type: "ReviewError" };
    if (e instanceof PyError) return { error: e.message, type: e.kind };
    return { type: "other" };
  }
}
/**
 * Python's answer as mine is compared: a malformed state's KeyError or TypeError (python-values'
 * errors here, as in the stages before) matches by kind, and a PyError of mine by kind and text.
 */
function theirs(r: any, got: Got): Got {
  if ("json" in r) return { json: r.json };
  if (r.type === "CorrectableToolInput") return { error: r.error, type: r.type, details: text(r.details) };
  if (r.type === "ReviewError") return { error: r.error, type: r.type };
  return got.type === "other" ? { type: "other" } : { error: r.error, type: r.type };
}

type Case = { label: string; module: string; fn: string; kwargs: Obj; run: (kw: Obj) => unknown; mutated?: boolean };
/**
 * Scenarios at or past the former 40-lookup cap: Python answered with the cap (no further lookups,
 * a network_limit checkpoint); this repository has no cap, so these run here without a comparison.
 */
const capped = (c: Case) => /network limit/.test(c.label);
/** Every case in one oracle call; with `mutated`, the arguments as the call left them are compared too. */
async function compare(cases: Case[]): Promise<Got[]> {
  const got: Got[] = [];
  for (const c of cases) {
    const kw = fresh(c.kwargs);
    const g = await mine(() => c.run(kw));
    if (c.mutated && "json" in g) g.kwargs = text(kw);
    got.push(g);
  }
  const compared = cases.filter(c => !capped(c));
  const answers = oracleRaw(compared.map(c => ({ op: "core", module: c.module, function: c.fn, args: [], kwargs: c.kwargs, mutated: c.mutated })));
  const want: any[] = cases.map(c => capped(c) ? null : answers.shift());
  cases.forEach((c, i) => {
    if (want[i] === null) return;
    const expected = theirs(want[i], got[i]);
    if (c.mutated && "json" in want[i]) expected.kwargs = want[i].kwargs_json;
    assert.deepEqual(got[i], expected, c.label);
  });
  return got;
}

// ---------------------------------------------------------------------------------------------
// reference_candidates

const TITLE = "A synthetic reporting statement: guidelines for reporting synthetic studies";
const ENTRY = `Lee J, Park S, Choi H. 2007. ${TITLE}. *Synthetic Journal* 370(9596): 1453–1457.`;
function cand(cid: string, doi: string, volume: string, pages: string, o: Obj = {}): Obj {
  return {
    id: cid, provider: "crossref", identifier: doi, doi, title: o.title ?? TITLE, authors: [o.author ?? "Jin Lee", "Soo Park"], year: o.year ?? "2007",
    referenceId: "ref-0001", jobId: o.jobId ?? "j1", ...(o.version ? { version: o.version } : {}), publicationType: o.type ?? "journal-article",
    bibliography: { volume, pages, authors: [{ family: o.family ?? "Lee" }] },
    queryFields: { title: TITLE, author: o.queryAuthor ?? "Lee J, Park S, Choi H", year: "2007", doi: o.queryDoi ?? "", arxivId: "" },
  };
}
const setup = (cs: Obj[], entry = ENTRY, bindings: Obj = {}) => ({ state: { lookups: [{ candidates: cs }] }, job: { id: "j1", entries: [{ reference_id: "ref-0001", text: entry }], bindings } });
const C = (fn: string, kwargs: Obj, label = fn): Case => ({ label, module: "reference_candidates", fn, kwargs, run: kw => ({
  binding: () => candidates.binding(kw.job, kw.c), binding_for: () => candidates.bindingFor(kw.state, kw.job, kw.c),
  alternate_sources: () => candidates.alternateSources(kw.state, kw.job, kw.selected), _first_family: () => candidates.firstFamily(kw.c),
  _locates: () => candidates.locates(kw.c, kw.text) } as Record<string, () => unknown>)[fn]() });

test("candidate bindings: titles, DOIs, authors, years, arXiv versions and several publications of one work", async () => {
  const cited = cand("c-cited", "10.5555/lancet", "370", "1453-1457"), copy = cand("c-copy", "10.5555/epidemiology", "18", "800-804");
  const translation = { ...cand("c-de", "10.5555/de", "1", "1-5"), year: "2008" };
  const twin = cand("c-twin", "10.5555/twin", "370", "1453–1457");
  const arxivEntry = { reference_id: "ref1", text: "Vaswani. Attention. 2017. arXiv:1706.03762v2" };
  const arxivFields = { title: "Attention", author: "Vaswani", year: "2017", doi: "", arxivId: "1706.03762v2" };
  const arxiv = (version: string, doi = "10.48550/arxiv.1706.03762") => ({ id: "c", referenceId: "ref1", queryFields: arxivFields, title: "Attention", authors: ["Vaswani"], year: "2017", doi, version });
  const arxivJob = { entries: [arxivEntry] };
  const roads = { reference_id: "ref1", text: "Smith. Road markings. 2020." };
  const roadFields = { title: "Road markings", author: "Smith", year: "2020", doi: "", arxivId: "" };
  const works = [0, 1].map(i => ({ id: String(i), jobId: "j", referenceId: "ref1", title: "Road markings", queryFields: roadFields, authors: ["Smith"], year: "2020", doi: `10.1234/work${i}`, provider: "crossref", identifier: `10.1234/work${i}` }));
  const cases: Case[] = [
    C("binding", { job: setup([]).job, c: cited }, "whole cited author list"),
    C("binding", { job: setup([]).job, c: { ...cited, queryFields: { ...cited.queryFields, author: "Lee" } } }, "one surname"),
    C("binding", { job: setup([]).job, c: cand("c2", "10.5555/other", "370", "1453-1457", { author: "Ana Kim", family: "Kim" }) }, "another first author"),
    C("binding", { job: setup([]).job, c: cand("c3", "10.5555/x", "1", "1", { queryDoi: "10.5555/x" }) }, "DOI match"),
    C("binding", { job: setup([]).job, c: cand("c4", "10.5555/x", "1", "1", { queryDoi: "10.5555/y" }) }, "DOI conflict"),
    C("binding", { job: setup([]).job, c: cand("c5", "https://doi.org/10.5555/X.", "1", "1", { queryDoi: "10.5555/x" }) }, "DOI normalized"),
    C("binding", { job: setup([]).job, c: cand("c6", "10.5555/x", "1", "1", { title: "Another title" }) }, "title not in the entry"),
    C("binding", { job: setup([]).job, c: { ...cand("c7", "10.5555/x", "1", "1"), bibliography: null, authors: ["Hyun-jin  Lee"] } }, "family from the author list"),
    C("binding", { job: setup([]).job, c: { ...cand("c8", "10.5555/x", "1", "1"), bibliography: { authors: ["x"] }, authors: [] } }, "no family"),
    C("binding", { job: setup([]).job, c: { ...cand("c9", "10.5555/x", "1", "1"), authors: ["  "] } }, "a blank author"),
    C("binding", { job: setup([]).job, c: { ...cand("c10", "10.5555/x", "1", "1"), referenceId: "ref-0009" } }, "unknown reference"),
    C("binding", { job: setup([]).job, c: { ...cand("c11", "10.5555/x", "1", "1"), queryFields: {} } }, "no query fields"),
    C("binding", { job: arxivJob, c: arxiv("1706.03762v7") }, "another arXiv version"),
    C("binding", { job: arxivJob, c: arxiv("1706.03762v2") }, "the cited arXiv version"),
    C("binding", { job: arxivJob, c: arxiv("1706.03762v2", "10.48550/arxiv.1706.03763") }, "another arXiv DOI"),
    C("binding", { job: { entries: [{ reference_id: "ref1", text: "Witten. Strings. 1998. arXiv:hep-th/9802150" }] }, c: { ...arxiv(""), queryFields: { title: "Strings", author: "Witten", year: "1998", doi: "" }, title: "Strings", authors: ["E Witten"], year: "1998", doi: "10.48550/arxiv.hep-th/9802150" } }, "old-style arXiv id"),
    C("_first_family", { c: { authors: [5] } }), C("_first_family", { c: { bibliography: { authors: { a: 1 } } } }),
    C("_locates", { c: cited, text: ENTRY }), C("_locates", { c: twin, text: ENTRY }), C("_locates", { c: { bibliography: { volume: 370, pages: "p1453" } }, text: ENTRY }),
    C("_locates", { c: { bibliography: { volume: "37", pages: "1453" } }, text: ENTRY }), C("_locates", { c: { bibliography: { volume: "3.7", pages: "(1)" } }, text: "vol 3.7 (1)" }),
  ];
  for (const [label, cs, entry, c] of [
    ["the cited copy", [copy, cited], ENTRY, cited], ["the other copy", [copy, cited], ENTRY, copy], ["never matched", [copy, cited, translation], ENTRY, translation],
    ["cannot tell apart", [copy, cited], `Lee J, Park S, Choi H. 2007. ${TITLE}.`, cited], ["cannot tell apart, other", [copy, cited], `Lee J, Park S, Choi H. 2007. ${TITLE}.`, copy],
    ["twins at the cited place", [cited, twin], ENTRY, cited], ["twins, other", [cited, twin], ENTRY, twin],
    ["other jobs ignored", [copy, { ...cited, jobId: "j2" }], ENTRY, copy],
    ["no DOI: provider and identifier", [{ ...copy, doi: "" }, { ...cited, doi: null }], ENTRY, cited],
  ] as [string, Obj[], string, Obj][]) cases.push(C("binding_for", { ...setup(cs, entry), c }, label));
  cases.push(C("binding_for", { state: { lookups: [{ candidates: works }] }, job: { id: "j", entries: [roads] }, c: works[0] }, "multiple matching works"));
  cases.push(C("binding_for", { state: { lookups: [{}, { candidates: [cited] }] }, job: setup([]).job, c: cited }, "a lookup without candidates"));
  await compare(cases);
});

test("alternate sources keep identity, version, type, task and reviewer boundaries", async () => {
  const selected = cand("c-sel", "10.5555/lancet", "370", "1453-1457");
  const other = { ...cand("c-alt", "10.5555/LANCET", "370", "1453-1457", { type: "indexed-article" }), provider: "europepmc", pmcid: "PMC12345" };
  const bound = { "ref-0001": { candidateId: "c-sel", status: "machine_match" } };
  const base = (cs: Obj[], bindings: Obj = bound) => ({ ...setup(cs, ENTRY, bindings), selected });
  const cases: Case[] = [
    C("alternate_sources", base([selected, other]), "an eligible alternate"),
    C("alternate_sources", base([selected, other, { ...other, id: "c-alt2" }]), "two alternates"),
    C("alternate_sources", base([selected, other], { "ref-0001": { candidateId: "c-sel", status: "reviewer_selected" } }), "reviewer choice"),
    C("alternate_sources", base([selected, other], {}), "no binding"),
    C("alternate_sources", { ...base([selected, other]), selected: { ...selected, doi: "" } }, "no DOI"),
  ];
  for (const [change, over] of [["title", { title: "Different source" }], ["doi", { doi: "10.5555/other" }], ["version", { version: "v2" }], ["preprint", { publicationType: "preprint" }],
    ["unknown type", { publicationType: "unknown" }], ["other job", { jobId: "j2" }], ["other reference", { referenceId: "ref-0002" }], ["same id", { id: "c-sel" }],
    ["no type", { publicationType: undefined }]] as [string, Obj][]) {
    cases.push(C("alternate_sources", base([selected, { ...other, ...over }]), change));
  }
  const conflict = { ...fresh(other), id: "other-identity", doi: "10.5555/other", identifier: "10.5555/other" };
  cases.push(C("alternate_sources", base([selected, other, conflict]), "ambiguous identities"));
  await compare(cases);
});

// ---------------------------------------------------------------------------------------------
// reference_progress

const ENTRIES = [
  { reference_id: "ref-0001", text: "Smith J. Road markings. Test Journal. 2020;1:1-3. doi:10.1234/test-one" },
  { reference_id: "ref-0002", text: "Jones K. Navigation. Test Journal. 2021;2:4-6." },
  { reference_id: "ref-0003", text: "김철수. 도로 표지와 길찾기 연구. 교통학회지. 2019." },
];
const FIELDS: Obj = {
  "ref-0001": { referenceId: "ref-0001", title: "Road markings", author: "Smith J", year: "2020" },
  "ref-0003": { referenceId: "ref-0003", title: "도로 표지와 길찾기 연구", author: "김철수", year: "2019" },
};
const crossrefBody = (doi: string, title: string, family: string, year: number) => JSON.stringify({ message: { DOI: doi, type: "journal-article", title: [title], author: [{ family }], published: { "date-parts": [[year]] } } });
const epmcBody = (doi: string, title: string, pmcid = "PMC12345") => JSON.stringify({ hitCount: 1, resultList: { result: [{ source: "MED", id: "123", pmcid, title, authorString: "Smith J", pubYear: "2020", doi }] } });

/** A lookup as reference_agent records one: the plan, its outcome, its candidates bound to the job. */
function lookup(state: Obj, job: Obj, rid: string, provider: string, body: string | null, status = "candidates"): Obj {
  const entry = job.entries.find((e: Obj) => e.reference_id === rid);
  const plan = plans(entry, FIELDS[rid]).find(p => p.provider === provider)!;
  const record: Obj = { id: `lookup-${state.lookups.length + 1}`, jobId: job.id, request: plan, status };
  if (body !== null) {
    record.candidates = normalize(provider, body).map(c => {
      Object.assign(c, { referenceId: rid, queryFields: plan.fields, jobId: job.id });
      c.id = "candidate-" + hash([c.id, rid, job.id]).slice(0, 24);
      return c;
    });
  }
  state.lookups.push(record);
  job.networkCount += 1;
  return record;
}
const sourceLookup = (state: Obj, job: Obj, c: Obj, kind: string, status = "http_error") => {
  const req = sourcePlan(c).find((p: Obj) => p.kind === kind);
  state.lookups.push({ id: `lookup-${state.lookups.length + 1}`, jobId: job.id, request: req, status });
  job.networkCount += 1;
};

/** A job on one link over two references (three with `third`), and its state. */
function world(third = false): { state: Obj; job: Obj; link: Obj } {
  const link = { id: "l1", referenceIds: third ? ["ref-0001", "ref-0002", "ref-0003"] : ["ref-0001", "ref-0002"] };
  const job: Obj = { id: "j1", flow: progress.FLOW, entries: fresh(ENTRIES), links: [link], bindings: {}, prepared: ["l1"], status: "running", networkCount: 0, networkLimit: 40 };
  return { state: { lookups: [], sources: [], jobs: [job] }, job, link };
}
const P = (fn: string, kwargs: Obj, label = fn, mutated = false): Case => ({ label, module: "reference_progress", fn, kwargs, mutated, run: kw => ({
  progress: () => progress.progress(kw.state, kw.job, kw.link, kw.force ?? null),
  pending_references: () => progress.pendingReferences(kw.state, kw.job, kw.link),
  pause: () => progress.pause(kw.state, kw.job, kw.link, kw.stage, kw.kind ?? null, kw.need ?? "", kw.summary ?? ""),
  resume: () => progress.resume(kw.job, kw.state, kw.checkpoint_id) } as Record<string, () => unknown>)[fn]() });

/** The scenarios each view and checkpoint is taken in. */
function scenarios(): [string, Obj][] {
  const out: [string, Obj][] = [];
  const add = (label: string, w: Obj) => out.push([label, fresh(w)]);
  let w = world(true);
  add("nothing looked up", w);
  w = world(true);
  lookup(w.state, w.job, "ref-0001", "crossref", crossrefBody("10.1234/test-one", "Road markings", "Smith", 2020));
  add("candidates, no binding", w);
  const first = w.state.lookups[0].candidates[0];
  w.job.bindings["ref-0001"] = candidates.bindingFor(w.state, w.job, first);
  add("machine match, no source", w);
  lookup(w.state, w.job, "ref-0001", "europepmc", epmcBody("10.1234/test-one", "Road markings."));
  add("an alternate with a PMCID", w);
  sourceLookup(w.state, w.job, first, "locations");
  add("an attempted path", w);
  const alternate = w.state.lookups[1].candidates[0];
  sourceLookup(w.state, w.job, alternate, "fulltext");
  add("one alternate path attempted", w);
  w.state.sources.push({ id: "fulltext-1", candidateId: first.id, version: null, kind: "fulltext", blocks: [] });
  add("full text bound", w);
  w.job.materialRequests = [{ linkId: "l1", referenceIds: ["ref-0001"], sourceIds: ["fulltext-1"] }];
  add("materials requested, none new", w);
  w.job.materialRequests.push({ linkId: "l1", referenceIds: ["ref-0001", "ref-0003"], sourceIds: [], returnedForAssessment: true });
  add("materials returned for assessment", w);
  w.job.materialRequests.push({ linkId: "l1", referenceIds: ["ref-0001"], sourceIds: [] });
  add("materials requested, a new source", w);
  w = world();
  lookup(w.state, w.job, "ref-0001", "crossref", crossrefBody("10.1234/test-one", "Road markings", "Smith", 2021));
  w.job.bindings["ref-0001"] = candidates.bindingFor(w.state, w.job, w.state.lookups[0].candidates[0]);
  add("needs confirmation", w);
  w = world(true);
  lookup(w.state, w.job, "ref-0001", "crossref", crossrefBody("10.1234/test-one", "Road markings", "Smith", 2021));
  w.job.bindings["ref-0001"] = candidates.bindingFor(w.state, w.job, w.state.lookups[0].candidates[0]);
  lookup(w.state, w.job, "ref-0003", "pubmed", JSON.stringify({ esearchresult: { idlist: ["28379789"] } }));
  w.job.bindings["ref-0003"] = { candidateId: w.state.lookups[1].candidates[0].id, status: "needs_confirmation" };
  add("needs confirmation, a PubMed record", w);
  w.state.sources.push({ id: "abstract-1", candidateId: w.state.lookups[1].candidates[0].id, kind: "abstract", version: "v1" });
  w.job.bindings["ref-0003"].status = "reviewer_selected";
  w.job.scopeOverrides = { l1: { reason: "초록으로 충분" } };
  add("reviewer choice, abstract and override", w);
  w.job.networkCount = 40;
  add("network limit", w);
  w = world(true);
  lookup(w.state, w.job, "ref-0003", "crossref", JSON.stringify({ message: { items: [] } }), "empty");
  add("an empty lookup", w);
  w.job.networkCount = 45;
  add("over the network limit", w);
  w = world();
  w.job.inheritedCandidates = [{ id: "inherited-1", doi: "10.1234/test-one", provider: "crossref", identifier: "10.1234/test-one", title: "Road markings", referenceId: "ref-0001", jobId: "j0" }];
  w.job.bindings["ref-0001"] = { candidateId: "inherited-1", status: "machine_match" };
  add("an inherited candidate", w);
  return out;
}

test("acquisition progress views over a job's lookups, bindings and sources", async () => {
  const cases: Case[] = [];
  for (const [label, w] of scenarios()) {
    cases.push(P("progress", { state: w.state, job: w.job, link: w.link }, `progress: ${label}`));
    cases.push(P("pending_references", { state: w.state, job: w.job, link: w.link }, `pending: ${label}`));
  }
  const [, w] = scenarios()[2];
  cases.push(P("progress", { state: w.state, job: w.job, link: w.link, force: ["ref-0001"] }, "forced"));
  cases.push(P("progress", { state: w.state, job: w.job, link: w.link, force: "ref-0001" }, "forced by a str"));
  cases.push(P("progress", { state: w.state, job: { ...w.job, entries: [] }, link: { id: "l1", referenceIds: ["ref-0002"] } }, "no entry"));
  const got = await compare(cases);
  assert.ok(got.some(g => g.json?.includes('"alternateFor"')) && got.some(g => g.json?.includes('"needsBibliographicFields"')) && got.some(g => g.json?.includes('"pubmed-record"')));
});

test("checkpoints: pause in every kind, and resume only on a change", async () => {
  const cases: Case[] = [];
  for (const [label, w] of scenarios()) {
    cases.push(P("pause", { state: w.state, job: w.job, link: w.link, stage: "prepare" }, `pause: ${label}`, true));
  }
  const [, w] = scenarios()[6];
  for (const kind of ["materials", "identity", "fulltext", "unknown"]) {
    cases.push(P("pause", { state: w.state, job: w.job, link: w.link, stage: "assess", kind, need: kind === "materials" ? "표 3의 값" : "", summary: "요약" }, `pause as ${kind}`, true));
  }
  cases.push(P("pause", { state: w.state, job: w.job, link: null, stage: "index" }, "pause without a link", true));
  cases.push(P("pause", { state: w.state, job: { ...w.job, checkpoints: [{ id: "checkpoint-1" }] }, link: w.link, stage: "prepare", kind: "identity" }, "a second checkpoint", true));
  const paused = await compare(cases.filter(c => c.label !== "a second checkpoint"));
  const second = await mine(() => progress.pause(fresh(w.state), { ...fresh(w.job), checkpoints: [{ id: "checkpoint-1" }] }, w.link, "prepare", "identity"));
  assert.equal(JSON.parse(second.json!).id, "checkpoint-2");
  assert.deepEqual(new Set(paused.filter(g => g.json).map(g => JSON.parse(g.json!).kind)), new Set(["identity", "fulltext", "materials"]));
  // There is no budget or network-limit checkpoint any more.
  for (const kind of ["budget", "network_limit"]) assert.throws(() => progress.pause(fresh(w.state), fresh(w.job), w.link, "assess", kind));

  // Resume: each refusal, then the changes that allow it.
  const pausedAt = (index: number, kind: string | null = null) => {
    const [, x] = scenarios()[index];
    progress.pause(x.state, x.job, x.link, "prepare", kind);
    return x;
  };
  const R = (x: Obj, label: string, id = x.job.checkpoint?.id ?? "checkpoint-1") => P("resume", { job: x.job, state: x.state, checkpoint_id: id }, label, true);
  const resumes: Case[] = [];
  let x = pausedAt(2);
  resumes.push(R(x, "nothing changed"), R(x, "another checkpoint id", "checkpoint-9"));
  resumes.push(R({ ...x, job: { ...x.job, flow: "old" } }, "another flow"), R({ ...x, job: { ...x.job, status: "running" } }, "not waiting"));
  resumes.push(R({ ...x, job: { ...x.job, checkpoint: { ...x.job.checkpoint, resolution: "defer" } } }, "deferred"));
  resumes.push(R({ ...x, job: { ...x.job, checkpoint: { ...x.job.checkpoint, resolution: "use_available" }, prepared: ["l0", "l1", "l1"] } }, "use available"));
  resumes.push(R({ ...x, job: { ...x.job, checkpoint: { ...x.job.checkpoint, linkId: "l9" } } }, "an unknown link"));
  const withSource = fresh(x);
  withSource.state.sources.push({ id: "pdf-1", candidateId: x.job.bindings["ref-0001"].candidateId, kind: "uploaded_pdf", version: null });
  resumes.push(R(withSource, "a new source"));
  const rebound = fresh(x);
  rebound.job.bindings["ref-0001"].status = "reviewer_selected";
  resumes.push(R(rebound, "a changed binding"));
  const shorter = fresh(x);
  shorter.job.checkpoint.checked = shorter.job.checkpoint.checked.slice(0, 1);
  resumes.push(R(shorter, "the checked list is shorter"));
  const longer = fresh(x);
  longer.job.checkpoint.checked.push(longer.job.checkpoint.checked[0]);
  resumes.push(R(longer, "the checked list is longer"));
  const changedThenShort = fresh(withSource);
  changedThenShort.job.checkpoint.checked = changedThenShort.job.checkpoint.checked.slice(0, 1);
  resumes.push(R(changedThenShort, "changed before the lists part"));
  const reloaded = JSON.parse(JSON.stringify(withSource));
  resumes.push(R(reloaded, "after a JSON reload"));
  const resumed = await compare(resumes);
  x = pausedAt(6, "identity");
  assert.throws(() => progress.resume({ ...x.job, checkpoint: null }, x.state, "checkpoint-1"), /Checkpoint unavailable/);
  assert.deepEqual(resumes.filter((_, i) => resumed[i].json).map(c => c.label), ["deferred", "use available", "a new source", "a changed binding", "changed before the lists part", "after a JSON reload"]);
});

// ---------------------------------------------------------------------------------------------
// reference_integrity

const I = (fn: string, kwargs: Obj, label = fn): Case => ({ label, module: "reference_integrity", fn, kwargs, run: kw => ({
  compare_identity: () => integrity.compareIdentity(kw.fields, kw.records, kw.observations ?? []),
  title_key: () => integrity.titleKey(kw.text) } as Record<string, () => unknown>)[fn]() });

test("identity comparison and title keys", async () => {
  const rec = (o: Obj) => ({ provider: "crossref", identifier: o.doi ?? "x", doi: "10.1234/one", queriedDoi: "10.1234/one", title: "A real title", year: "2020", authors: ["Smith"], extra: 1, ...o });
  const f = (o: Obj = {}) => ({ doi: "10.1234/one", title: "A real title", author: "Smith", year: "2020", arxivId: "", ...o });
  await compare([
    I("compare_identity", { fields: f(), records: [rec({})] }, "consistent"),
    I("compare_identity", { fields: f({ title: "한국어 제목", author: "" }), records: [rec({ title: "English title" })] }, "metadata difference"),
    I("compare_identity", { fields: f({ title: "Another real title" }), records: [rec({}), rec({ doi: "10.1234/two", queriedDoi: "", title: "Another real title" })] }, "conflict"),
    I("compare_identity", { fields: f(), records: [rec({ doi: "10.1234/two", queriedDoi: "" })] }, "unresolved identifier"),
    I("compare_identity", { fields: f({ doi: "" }), records: [rec({}), rec({ provider: "europepmc", identifier: "MED:1", doi: "HTTPS://DOI.ORG/10.1234/ONE" })] }, "one title candidate"),
    I("compare_identity", { fields: f({ doi: "" }), records: [rec({}), rec({ doi: "10.1234/two" })] }, "ambiguous"),
    I("compare_identity", { fields: f({ doi: "" }), records: [rec({ doi: null, identifier: "a" }), rec({ doi: "", identifier: "b" })] }, "ambiguous by identifier"),
    I("compare_identity", { fields: f({ doi: "", title: "" }), records: [rec({})], observations: [{ outcome: "http_error" }] }, "no title"),
    I("compare_identity", { fields: f({ title: "ＣＯＶＩＤ–19: A trial" }), records: [rec({ title: "covid-19 A trial", doi: "10.1234/one" })] }, "typography"),
    I("compare_identity", { fields: {}, records: [] }, "nothing"),
    I("compare_identity", { fields: f(), records: [{ title: 5 }] }, "a malformed record"),
    I("title_key", { text: "COVID–19: A trial" }), I("title_key", { text: "ﬁ ① Å Ⅻ 한글 😀" }), I("title_key", { text: 5 }),
  ]);
});

const auditEntry = (doi = "10.1234/one", title = "A real title"): [Obj, Obj] => [{ reference_id: "r1", dois: doi ? [doi] : [], text: `Smith. ${title}. 2020. ${doi}` }, { title, author: "Smith", year: "2020" }];
const workReply = (title = "A real title", doi = "10.1234/one") => ({ outcome: "complete", status: 200, body: JSON.stringify({ message: { DOI: doi, title: [title], author: [{ family: "Smith" }], published: { "date-parts": [[2020]] } } }) });

/** The audit with a transport answering by URL, here and in Python's IntegrityAudit. */
async function audits(label: string, replies: Record<string, Obj>, runs: [Obj, Obj][], options: Obj = {}) {
  const calls: Obj[] = [];
  const transport = (req: Obj) => {
    calls.push(req);
    if (!(req.url in replies)) throw new Error("no answer for " + req.url);
    return Promise.resolve(replies[req.url]);
  };
  const [want] = oracle([{ op: "integrity", replies, audits: runs, options }]);
  let audit: integrity.IntegrityAudit;
  try { audit = new integrity.IntegrityAudit(transport, options.max_requests ?? 40); } catch (e) {
    assert.deepEqual({ error: (e as Error).message, type: "ReviewError" }, want, label);
    return;
  }
  const results: Got[] = [];
  for (const [entry, params] of runs) results.push(await mine(() => audit.audit(fresh(entry), fresh(params))));
  assert.deepEqual(results, want.results.map((r: any, i: number) => r.type === "RuntimeError" ? { type: "other" } : theirs(r, results[i])), label);
  assert.equal(text(calls), want.calls, `${label}: requests`);
  assert.deepEqual([audit.requests, audit.cacheHits], [want.requests, want.cacheHits], `${label}: counters`);
  assert.equal(text([...audit.cache.values()]), want.cache, `${label}: cache`);
}

test("the integrity audit: DOI first, title fallback, cache, budget and failures", async () => {
  const [e, p] = auditEntry();
  const urls = plans(e, p).map(x => x.url);
  const [crossrefUrl, epmcUrl] = [urls.find(u => u.includes("crossref"))!, urls.find(u => u.includes("europepmc"))!];
  await audits("a direct match, then a duplicate from the cache", { [crossrefUrl]: workReply() }, [auditEntry(), [{ ...e, reference_id: "duplicate" }, p]]);
  const [e2, p2] = auditEntry("10.1234/one", "Another real title");
  const titleUrls = plans({ reference_id: "r1", dois: [], text: "Another real title Smith 2020" }, p2).map(x => x.url);
  await audits("a conflicting title", {
    ...Object.fromEntries(plans(e2, p2).map(x => [x.url, x.provider === "europepmc" ? { outcome: "complete", status: 200, body: '{"hitCount":0,"resultList":{"result":[]}}' } : workReply()])),
    ...Object.fromEntries(titleUrls.map(u => [u, workReply("Another real title", "10.1234/two")])),
  }, [[e2, p2]]);
  for (const outcome of ["http_error", "rate_limited", "network_error"]) {
    const failing = Object.fromEntries([...urls, ...plans({ reference_id: "r1", dois: [], text: "A real title Smith 2020" }, p).map(x => x.url)].map(u => [u, { outcome, status: 503, body: "unavailable" }]));
    await audits(`failure ${outcome}`, failing, [[e, p], [e, p]]);
  }
  await audits("an invalid identifier", {}, [auditEntry("10.invalid/not-real")]);
  await audits("no budget", {}, [[e, p]], { max_requests: 0 });
  await audits("a budget of one", { [crossrefUrl]: { outcome: "complete", status: 200, body: "{}" } }, [[e, p]], { max_requests: 1 });
  await audits("a bad cap", {}, [], { max_requests: 101 });
  await audits("an uncaught transport failure keeps its reservation", {}, [[e, p], [e, p]]);
  await audits("contract errors are recorded", {
    [crossrefUrl]: { outcome: "complete", status: 200, body: "not json" },
    [epmcUrl]: { outcome: "complete", status: 200, body: '{"hitCount": "x"}' },
  }, [[e, p]]);
  await audits("a reply without a body or status", { [crossrefUrl]: { outcome: "complete", body: null }, [epmcUrl]: { outcome: "empty" } }, [[e, p]]);
  await audits("an IndexError is not caught", { [crossrefUrl]: { outcome: "complete", body: JSON.stringify({ message: { DOI: "10.1234/one", title: [] } }) } }, [[e, p]]);
  await audits("a mis-copied field", {}, [[e, { ...p, title: "Not in it" }]]);
  await audits("title only", Object.fromEntries(plans({ reference_id: "r1", dois: [], text: "Smith. A real title. 2020." }, p).map(x => [x.url, workReply()])), [auditEntry("")]);
});

/**
 * Stage 6b against the Python core: reference_agent's lookups. Every provider's reply through
 * agent_lookup_result over one long preparation (metadata, source metadata, PubMed records, JATS
 * from Europe PMC and PMC, Unpaywall locations), identity binding (machine match, the reviewer's
 * choice, another copy of the same work, the corrections that keep an identification), and each
 * malformed reply the except clause catches or lets through.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Agent, CROSSREF_BODY, LINK, ROAD, Run, document, indexed, last, noNetwork, restoreNetwork, type Obj } from "./reference-agent-harness.ts";
import { fresh } from "./python-values.ts";

before(noNetwork);
after(restoreNetwork);

const TOUR = [
  "Introduction",
  "표지 개선은 길찾기를 돕지만 효과는 다르다 [1-4].",
  "References",
  "[1] Smith J. Road markings. Test Journal. 2020;1:1-3. doi:10.1234/test-one",
  "[2] Lee J, Park S. A synthetic reporting statement for navigation studies. Synthetic Journal. 2007;370:1453-1457.",
  "[3] Kim H. Preprint signs. bioRxiv 2020; doi:10.1101/2020.01.01.12345",
  "[4] Vaswani A. Attention is all you need. NeurIPS 2017; arXiv:1706.03762v2",
];
const FIELDS: Record<string, Obj> = {
  "ref-0001": ROAD,
  "ref-0002": { referenceId: "ref-0002", title: "A synthetic reporting statement for navigation studies", author: "Lee J", year: "2007" },
  "ref-0003": { referenceId: "ref-0003", title: "Preprint signs", author: "Kim", year: "2020" },
  "ref-0004": { referenceId: "ref-0004", title: "Attention is all you need", author: "Vaswani", year: "2017" },
};
const WORKS: Record<string, Obj> = {
  "ref-0001": { doi: "10.1234/test-one", title: "Road markings", given: "J", family: "Smith", year: 2020, volume: "1", page: "1-3", pmcid: "PMC1001" },
  "ref-0002": { doi: "10.5555/synthetic-a", title: "A synthetic reporting statement for navigation studies", given: "Jin", family: "Lee", year: 2007, volume: "370", page: "1453-1457", pmcid: "" },
  "ref-0003": { doi: "10.1101/2020.01.01.12345", title: "Preprint signs", given: "H", family: "Kim", year: 2020, volume: "", page: "", pmcid: "" },
  "ref-0004": { doi: "10.48550/arxiv.1706.03762", title: "Attention is all you need", given: "Ashish", family: "Vaswani", year: 2017, volume: "", page: "", pmcid: "" },
};
const crossrefWork = (w: Obj, over: Obj = {}) => ({ DOI: w.doi, type: "journal-article", title: [w.title], author: [{ given: w.given, family: w.family }],
  published: { "date-parts": [[w.year]] }, "container-title": ["Synthetic Journal"], volume: w.volume, page: w.page,
  abstract: "<jats:p>Signs helped navigation in <jats:italic>one</jats:italic> setting.</jats:p>", ...over });
const europepmcRow = (w: Obj) => ({ source: "MED", id: "1001", pmcid: w.pmcid, title: w.title, authorString: `${w.family} ${w.given[0]}`, pubYear: String(w.year), doi: w.doi,
  abstractText: "Signs helped navigation in one setting. Broader effects were not tested.", journalInfo: { volume: w.volume, journal: { title: "Synthetic Journal", medlineAbbreviation: "Synth J" } }, pageInfo: w.page });
const openalexWork = (w: Obj) => ({ id: "https://openalex.org/W" + w.year, display_name: w.title, authorships: [{ author: { display_name: `${w.given} ${w.family}` } }],
  publication_year: w.year, doi: "https://doi.org/" + w.doi, type: "article", ids: { pmcid: w.pmcid ? "https://www.ncbi.nlm.nih.gov/pmc/articles/" + w.pmcid : null },
  abstract_inverted_index: { Signs: [0], helped: [1], navigation: [2] }, biblio: { volume: w.volume, issue: "1", first_page: w.page.split("-")[0] || null, last_page: w.page.split("-")[1] || null },
  primary_location: { source: { display_name: "Synthetic Journal", issn: ["1234-5678"] } }, publication_date: `${w.year}-01-01` });
const ATOM = (entries: string) => `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>${entries ? 1 : 0}</opensearch:totalResults>${entries}</feed>`;
const ARXIV_ENTRY = `<entry><id>http://arxiv.org/abs/1706.03762v2</id><title>Attention is all you need</title><author><name>Ashish Vaswani</name></author><published>2017-06-12T17:57:34Z</published><summary>Synthetic abstract of the transformer.</summary><arxiv:doi>10.5555/published</arxiv:doi><arxiv:journal_ref>Synthetic Proceedings 30</arxiv:journal_ref></entry>`;
const jats = (doi: string, title: string) => `<article><front><article-meta><article-id pub-id-type="doi">${doi}</article-id><title-group><article-title>${title}</article-title></title-group>`
  + `<pub-date pub-type="epub"><year>2020</year></pub-date></article-meta></front><body><p>Signs helped navigation in one setting.</p><p>Broader effects were not tested.</p>`
  + `<table-wrap id="t1"><label>Table 1</label><caption><p>Estimates</p></caption><table><thead><tr><th>Group</th><th>Estimate</th></tr></thead><tbody><tr><td>Never</td><td>1.00</td></tr><tr><td>Current</td><td>0.89</td></tr></tbody></table><table-wrap-foot><p>Synthetic note</p></table-wrap-foot></table-wrap>`
  + `<fig id="f1"><label>Figure 1</label><caption><p>Signs</p></caption><graphic/></fig><supplementary-material id="s1"><label>Data S1</label></supplementary-material></body></article>`;
const efetch = (pmid: string, w: Obj) => `<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID>${pmid}</PMID><Article><Journal><Title>Synthetic Journal</Title><ISOAbbreviation>Synth J</ISOAbbreviation>`
  + `<JournalIssue><Volume>${w.volume}</Volume><Issue>9</Issue><PubDate><Year>${w.year}</Year></PubDate></JournalIssue></Journal><ArticleTitle>${w.title}</ArticleTitle>`
  + `<Pagination><MedlinePgn>${w.page}</MedlinePgn></Pagination><ELocationID EIdType="pii">S0140</ELocationID><Abstract><AbstractText Label="A">Synthetic</AbstractText><AbstractText>abstract.</AbstractText></Abstract>`
  + `<AuthorList CompleteYN="Y"><Author><LastName>${w.family}</LastName><ForeName>${w.given}</ForeName></Author><Author><CollectiveName>Synthetic Group</CollectiveName></Author></AuthorList></Article>`
  + `<ArticleDate DateType="Electronic"><Year>${w.year}</Year><Month>01</Month><Day>02</Day></ArticleDate></MedlineCitation><PubmedData><ArticleIdList><ArticleId IdType="doi">${w.doi}</ArticleId>`
  + `<ArticleId IdType="pmc">PMC2002</ArticleId></ArticleIdList></PubmedData></PubmedArticle></PubmedArticleSet>`;

/** A synthetic reply for a reserved request, by its provider and kind. */
function replyFor(state: Obj, record: Obj): Obj {
  const req = record.request;
  const rid = req.referenceId ?? state.lookups.flatMap((l: Obj) => l.candidates ?? []).find((c: Obj) => c.id === req.candidateId)?.referenceId;
  const w = WORKS[rid];
  const ok = (body: unknown) => ({ outcome: "complete", status: 200, contentType: "application/json", body: typeof body === "string" ? body : JSON.stringify(body), sha256: "synthetic" });
  const search = !req.url.includes("/works/") && !req.url.includes("/dois/") && req.provider !== "europepmc";
  if (req.kind === "metadata") {
    switch (req.provider) {
      case "crossref": return search
        ? ok({ message: { items: rid === "ref-0002" ? [crossrefWork(w), crossrefWork({ ...w, doi: "10.5555/synthetic-b", volume: "12", page: "1-5" })] : [crossrefWork(w)] } })
        : ok({ message: crossrefWork(w) });
      case "pubmed": return ok({ esearchresult: { count: "1", idlist: rid === "ref-0004" ? [] : ["28379789"] } });
      case "europepmc": return rid === "ref-0003" ? { outcome: "rate_limited", status: 429, body: "slow down" } : ok({ hitCount: 1, resultList: { result: [europepmcRow(w)] } });
      case "openalex": return search ? ok({ meta: { count: 1 }, results: [openalexWork(w)] }) : ok(openalexWork(w));
      case "datacite": return search ? ok({ data: [] }) : rid === "ref-0003" ? { outcome: "http_error", status: 404, body: "{\"errors\": [{\"status\": \"404\"}]}" }
        : ok({ data: { attributes: { doi: w.doi, titles: [{ title: w.title }], creators: [{ name: `${w.family}, ${w.given}` }], publicationYear: w.year,
          descriptions: [{ descriptionType: "Other", description: "x" }, { descriptionType: "Abstract", description: "A DataCite abstract." }], types: { resourceTypeGeneral: "Preprint" } } } });
      case "arxiv": return ok(rid === "ref-0004" ? ATOM(ARXIV_ENTRY) : ATOM(""));
      case "biorxiv": return ok({ messages: [{ status: "ok" }], collection: [{ doi: w.doi, title: w.title, authors: "Kim, H.; Doe, A.", date: "2020-01-01", version: "2", abstract: "A preprint abstract.", published: "NA" }] });
      case "medrxiv": return ok({ messages: [{ status: "no posts found" }], collection: [] });
    }
  }
  if (req.kind === "source-metadata") return ok({ hitCount: 1, resultList: { result: [europepmcRow({ ...w, pmcid: w.pmcid || "PMC3003" })] } });
  if (req.kind === "pubmed-record") return ok(efetch("28379789", w));
  if (req.kind === "fulltext") return req.provider === "pmc" ? ok(`<pmc-articleset>${jats(w.doi, w.title)}</pmc-articleset>`) : ok(jats(w.doi, w.title));
  if (req.kind === "locations") return ok({ doi: w.doi, is_oa: true, oa_locations: [{ url_for_pdf: "https://publisher.invalid/full.pdf", version: "publishedVersion", license: "cc-by" }, { url: "https://repository.invalid/x", version: "acceptedVersion" }] });
  throw new Error(`no synthetic reply for ${req.url}`);
}

test("a preparation over four references: every provider's reply, identity binding and source acquisition", async () => {
  const run = new Run(), doc = document(TOUR);
  const agent = new Agent(run, doc);
  await indexed(agent, LINK(doc, "l1", { referenceIds: ["ref-0001", "ref-0002", "ref-0003", "ref-0004"] }));
  let task = await agent.task("prepare", "l1");
  const fetchAnswer = async (reply: Obj, label: string) => {
    if (reply.request) await agent.lookup(reply.request.id, replyFor(agent.state!, reply.request), `${label}: ${reply.request.request.provider} ${reply.request.request.kind}`);
  };
  for (const rid of Object.keys(FIELDS)) {
    for (let n = 0; n < 10; n++) {
      const reply = await agent.ok(task, "resolve_reference", FIELDS[rid], `resolve ${rid} ${n}`);
      if (!reply.request) break;
      await fetchAnswer(reply, rid);
    }
  }
  const providers = new Set(agent.state!.lookups.map((l: Obj) => l.request.provider));
  for (const p of ["crossref", "pubmed", "europepmc", "openalex", "datacite", "arxiv", "biorxiv", "medrxiv"]) assert.ok(providers.has(p), p);
  // Bind and acquire as the progress view directs.
  for (let n = 0; n < 60; n++) {
    const view = await agent.progress();
    if (!view.nextActions.length) break;
    const action = view.nextActions[0];
    const reply = await agent.tool(task, action.tool, action.arguments, `action ${n} ${action.tool} ${action.kind ?? ""}`);
    if (!("json" in reply)) { assert.equal(reply.type, "CorrectableToolInput"); break; }
    await fetchAnswer(reply.value, `action ${n}`);
  }
  const kinds = new Set(agent.state!.lookups.map((l: Obj) => l.request.kind));
  for (const k of ["source-metadata", "fulltext", "locations"]) assert.ok(kinds.has(k), k);
  const statuses = new Set(Object.values(agent.state!.jobs[0].bindings).map((b: any) => b.status));
  assert.ok(statuses.has("machine_match"), [...statuses].join());
  assert.ok(agent.state!.sources.some((s: Obj) => s.kind === "fulltext"));
  await agent.m("agent_progress", { job_id: "j1", link_id: "l1", language: "en" }, "progress en");
  run.check();
  // The PubMed candidate: its record is fetched before any match.
  const pmid = agent.state!.lookups.flatMap((l: Obj) => l.candidates ?? []).find((c: Obj) => c.needsMetadata);
  if (pmid) {
    const reply = await agent.tool(task, "get_reference_sources", { candidateId: pmid.id }, "the PubMed candidate");
    if ("json" in reply) await fetchAnswer(reply.value, "pubmed record");
  }
  // Finishing: continue while paths remain, else the checkpoint; the reviewer resolves it.
  for (let n = 0; n < 6; n++) {
    const done = await agent.tool(task, "finish_reference_preparation", { summary: "자료 확보 " + n, limits: "일부 미확보" }, `finish ${n}`);
    if (!("json" in done) || done.value.done) break;
    const action = done.value.result.acquisition.nextActions[0];
    const reply = await agent.tool(task, action.tool, action.arguments, `continue ${n}`);
    if ("json" in reply) await fetchAnswer(reply.value, `continue ${n}`);
  }
  const job = agent.state!.jobs[0];
  if (job.status === "awaiting_user") {
    const cp = job.checkpoint;
    await run.fails("agent_resume", { document: doc, state: agent.state, job_id: "j1", checkpoint_id: cp.id }, "Provide materials, confirm identity, or explicitly defer first");
    const open = Object.entries(job.bindings).find(([, b]: [string, any]) => b.status === "needs_confirmation");
    if (open) {
      await run.fails("agent_checkpoint_action", { document: doc, state: agent.state, job_id: "j1", checkpoint_id: cp.id, choice: "use_available", reason: "좁힌다" },
        cp.actions.includes("use_available") ? "Resolve identity before narrowing the source scope" : "A current checkpoint, permitted choice and reviewer reason are required");
      await agent.apply("agent_choose", { job_id: "j1", candidate_id: (open[1] as Obj).candidateId, reason: "제목과 저자를 대조했다." }, "the reviewer chooses");
    } else {
      await agent.apply("agent_checkpoint_action", { job_id: "j1", checkpoint_id: cp.id, choice: "defer", reason: "나중에 확인한다." }, "the reviewer defers");
    }
    await agent.apply("agent_resume", { job_id: "j1", checkpoint_id: cp.id }, "resume after the choice");
    task = await agent.task("prepare", "l1");
    await agent.tool(task, "finish_reference_preparation", { summary: "다시", limits: "일부" }, "finish after resume");
  }
  run.check();
});

/** Indexed, with the first crossref DOI lookup of ref-0001 reserved. */
async function reserved(run: Run, texts = TOUR, rids = ["ref-0001", "ref-0002", "ref-0003", "ref-0004"]): Promise<[Agent, Obj, Obj]> {
  const agent = new Agent(run, document(texts));
  await indexed(agent, LINK(agent.doc, "l1", { referenceIds: rids }));
  const task = await agent.task("prepare", "l1");
  const reply = await agent.ok(task, "resolve_reference", FIELDS[rids[0]]);
  return [agent, task, reply];
}
const complete = (body: unknown) => ({ outcome: "complete", status: 200, body });

test("malformed metadata replies: what the except clause records, and what it lets through", async () => {
  const run = new Run();
  const [agent, , reply] = await reserved(run);
  const id = reply.request.id;
  const cases: [string, unknown][] = [
    ["not JSON", complete("{bad")],
    ["no message", complete("{}")],
    ["an error envelope", complete(JSON.stringify({ status: "error", message: { DOI: "x" }, error: "bad" }))],
    ["no items", complete(JSON.stringify({ message: { items: [] } }))],
    ["no title (IndexError, not caught)", complete(JSON.stringify({ message: { DOI: "10.1234/test-one", title: [] } }))],
    ["a title that is not a string", complete(JSON.stringify({ message: { DOI: "10.1234/test-one", title: [5] } }))],
    ["an author list that is not a list", complete(JSON.stringify({ message: { DOI: "10.1234/test-one", title: ["T"], author: 5 } }))],
    ["no body", { outcome: "complete" }],
    ["a body of null", { outcome: "complete", body: null }],
    ["a body that is a number", { outcome: "complete", body: 5 }],
    ["no outcome", { body: "x" }],
    ["a list", ["complete"]],
    ["a lone surrogate in the body", complete("\ud800")],
    ["an escaped lone surrogate in a DOI", complete('{"message": {"DOI": "10.1234/\\ud800", "title": ["T"]}}')],
    ["NaN in a year", complete('{"message": {"DOI": "10.1234/test-one", "title": ["Road markings"], "published": {"date-parts": [[NaN]]}}}')],
    ["a 4301-digit year", complete(`{"message": {"DOI": "x", "title": ["T"], "published": {"date-parts": [[${"9".repeat(4301)}]]}}}`)],
    ["a byte order mark", complete("﻿{}")],
    ["rate limited", { outcome: "rate_limited", status: 429, body: "slow" }],
    ["a transport error", { outcome: "transport_error", error: "ConnectError", body: "" }],
    ["extra fields kept", { outcome: "complete", status: 200, contentType: "application/json", sha256: "x", extra: [1, { a: null }], body: CROSSREF_BODY }],
  ];
  const got: Record<string, any> = {};
  for (const [label, response] of cases) got[label] = await run.m("agent_lookup_result", { document: agent.doc, state: agent.state, lookup_id: id, response }, label);
  const saved = (label: string) => { const l = JSON.parse(got[label].json).lookups[0]; return [l.status, l.error]; };
  assert.deepEqual(saved("not JSON"), ["response_contract_error", "Expecting property name enclosed in double quotes: line 1 column 2 (char 1)"]);
  assert.deepEqual(saved("no message"), ["response_contract_error", "'message'"]);
  assert.deepEqual(saved("an error envelope"), ["response_contract_error", "Scholarly API returned an error envelope"]);
  assert.deepEqual(saved("no body"), ["response_contract_error", "'body'"]);
  assert.equal(saved("an escaped lone surrogate in a DOI")[0], "response_contract_error");
  assert.equal(saved("a 4301-digit year")[0], "response_contract_error");
  assert.deepEqual(saved("no items"), ["empty", undefined]);
  assert.deepEqual([got["no title (IndexError, not caught)"].type, got["a body of null"].type, got["no outcome"].type, got["a lone surrogate in the body"].type],
    ["IndexError", "AttributeError", "KeyError", "UnicodeEncodeError"]);
  run.check();
});

test("malformed replies of each provider and source path", async () => {
  const run = new Run();
  // Walk ref-0002's title plans (crossref search, pubmed, europepmc, openalex, datacite, arxiv) and break each reply.
  const [agent, task] = await reserved(run, TOUR, ["ref-0002", "ref-0004"]);
  const bad: Record<string, unknown[]> = {
    crossref: [JSON.stringify({ message: { items: [{ DOI: "x", title: ["T"], author: [{ given: 1 }] }] } }), JSON.stringify({ message: { items: "abc" } })],
    pubmed: [JSON.stringify({ esearchresult: { ERROR: "bad term" } }), JSON.stringify({ esearchresult: { idlist: 5 } }), JSON.stringify({ esearchresult: { idlist: [5] } }),
      '{"esearchresult": {"idlist": ["\\udc00"]}}', JSON.stringify({ nothing: 1 })],
    europepmc: [JSON.stringify({ hitCount: "many", resultList: { result: [] } }), "{\"hitCount\": Infinity}", JSON.stringify({ hitCount: 1, resultList: { result: [{ source: 5, id: "1" }] } })],
    openalex: [JSON.stringify({ meta: {}, results: [{ id: "W", display_name: "T", authorships: [{ author: {} }] }] }), JSON.stringify({ meta: {}, results: [{ id: "W", display_name: "T", ids: { pmcid: 5 } }] })],
    datacite: [JSON.stringify({ data: [{ attributes: { doi: "x", titles: [] } }] }), JSON.stringify({ data: [{}] })],
    arxiv: ["<feed", '<!DOCTYPE x [<!ENTITY a "b">]><feed xmlns="http://www.w3.org/2005/Atom"/>', "<html/>",
      `<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/api/errors#x</id><title>Error</title></entry></feed>`,
      `<feed xmlns="http://www.w3.org/2005/Atom"></feed>`, "junk<feed/>"],
  };
  // An XML parser's own message is saved as the error; it is compared by status only.
  for (let n = 0; n < 10; n++) {
    const reply = await agent.ok(task, "resolve_reference", FIELDS["ref-0002"], `resolve ${n}`);
    if (!reply.request) break;
    const record = reply.request, provider = record.request.provider;
    for (const [i, body] of (bad[provider] ?? []).entries()) {
      await run.m("agent_lookup_result", { document: agent.doc, state: agent.state, lookup_id: record.id, response: complete(body) }, `${provider} malformed ${i}`,
        {}, provider === "arxiv" ? maskErrors : undefined);
    }
    await agent.lookup(record.id, replyFor(agent.state!, record), `${provider} well formed`);
  }
  run.check();
});

/** The parser's own text (ParseError, EntitiesForbidden) is not compared, only that it was saved. */
function maskErrors(value: any): any {
  for (const l of value.lookups ?? []) if (typeof l.error === "string") l.error = "<parser message>";
  return value;
}

test("source replies: source metadata, JATS full text, PubMed records and locations, well formed and not", async () => {
  const run = new Run();
  const agent = new Agent(run, document());
  await indexed(agent);
  const task = await agent.task("prepare", "l1");
  let reply = await agent.ok(task, "resolve_reference", ROAD);
  await agent.lookup(reply.request.id, complete(CROSSREF_BODY));
  const cid = agent.state!.lookups[0].candidates[0].id;
  reply = await agent.ok(task, "get_reference_sources", { candidateId: cid });
  assert.equal(reply.request.request.kind, "source-metadata");
  const w = WORKS["ref-0001"];
  const meta: unknown[] = [
    JSON.stringify({ hitCount: 2, resultList: { result: [europepmcRow(w), europepmcRow(w)] } }),
    JSON.stringify({ hitCount: 0, resultList: { result: [] } }),
    JSON.stringify({ hitCount: 1, resultList: { result: [europepmcRow({ ...w, doi: "10.1234/other" })] } }),
    "not json",
  ];
  for (const [i, body] of meta.entries()) await run.m("agent_lookup_result", { document: agent.doc, state: agent.state, lookup_id: reply.request.id, response: complete(body) }, `source metadata ${i}`);
  // A KeyError from reference_review's entry lookup (a python-values error here) is caught and saved as Python's str().
  const noEntries = fresh(agent.state);
  delete noEntries.jobs[0].entries;
  const caught = await run.m("agent_lookup_result", { document: agent.doc, state: noEntries, lookup_id: reply.request.id, response: replyFor(agent.state!, reply.request) }, "a job without entries");
  assert.deepEqual([JSON.parse(caught.json!).lookups[1].status, JSON.parse(caught.json!).lookups[1].error], ["response_contract_error", "'entries'"]);
  const badBindings = fresh(agent.state);
  badBindings.jobs[0].bindings = { "ref-0001": { ...badBindings.jobs[0].bindings["ref-0001"], candidateId: 5 } };
  await run.m("agent_lookup_result", { document: agent.doc, state: badBindings, lookup_id: reply.request.id, response: replyFor(agent.state!, reply.request) }, "a binding with a numeric candidate");
  await agent.lookup(reply.request.id, replyFor(agent.state!, reply.request), "source metadata with a PMCID");
  reply = await agent.ok(task, "get_reference_sources", { candidateId: cid }, "the full text next");
  assert.equal(reply.request.request.kind, "fulltext");
  const xmls: [string, boolean][] = [
    [jats("10.1234/other", "Road markings"), false],
    [`<article><front><article-meta><article-id pub-id-type="doi">10.1234/test-one</article-id></article-meta></front><body></body></article>`, false],
    [`<article><front><article-meta><article-id pub-id-type="doi">10.1234/test-one</article-id></article-meta></front><body><p>Only text.</p></body></article>`, false],
    [jats("10.1234/TEST-ONE", "A different title"), false],
    ["<article><front>", true],
    [JSON.stringify({ not: "xml" }), true],
  ];
  for (const [i, [body, parser]] of xmls.entries()) {
    await run.m("agent_lookup_result", { document: agent.doc, state: agent.state, lookup_id: reply.request.id, response: complete(body) }, `full text ${i}`, {}, parser ? maskErrors : undefined);
  }
  await agent.lookup(reply.request.id, replyFor(agent.state!, reply.request), "the full text");
  reply = await agent.ok(task, "get_reference_sources", { candidateId: cid }, "PMC next");
  await agent.lookup(reply.request.id, { ...replyFor(agent.state!, reply.request), body: `<pmc-articleset>${jats("10.1234/test-one", "Road markings")}</pmc-articleset>` }, "PMC");
  reply = await agent.ok(task, "get_reference_sources", { candidateId: cid }, "Unpaywall next");
  assert.equal(reply.request.request.kind, "locations");
  for (const [i, body] of [JSON.stringify({ doi: "10.1234/other", oa_locations: [] }), JSON.stringify({ doi: "10.1234/test-one" }), JSON.stringify({ doi: "10.1234/test-one", oa_locations: [5], is_oa: false })].entries()) {
    await run.m("agent_lookup_result", { document: agent.doc, state: agent.state, lookup_id: reply.request.id, response: complete(body) }, `locations ${i}`);
  }
  await agent.lookup(reply.request.id, { outcome: "configuration_required", error: "Unpaywall contact email is not configured", body: "" }, "unconfigured");
  const sources = await agent.ok(task, "get_reference_sources", { candidateId: cid }, "nothing left");
  assert.equal(sources.request, null);
  await agent.m("agent_progress", { job_id: "j1", link_id: "l1" });
  run.check();
  // A PubMed candidate's record: before identification only this path is open.
  const [b, btask] = await reserved(run, TOUR, ["ref-0002"]);
  for (let n = 0; n < 4; n++) {
    const r = await b.ok(btask, "resolve_reference", FIELDS["ref-0002"], `resolve ${n}`);
    if (!r.request) break;
    if (r.request.request.provider === "pubmed") { await b.lookup(r.request.id, replyFor(b.state!, r.request), "esearch"); break; }
    await b.lookup(r.request.id, { outcome: "http_error", status: 500, body: "" }, "skip " + r.request.request.provider);
  }
  const pm = b.state!.lookups.flatMap((l: Obj) => l.candidates ?? []).find((c: Obj) => c.needsMetadata);
  const record = await b.ok(btask, "get_reference_sources", { candidateId: pm.id }, "the PubMed record path");
  assert.equal(record.request.request.kind, "pubmed-record");
  const efetches = [efetch("1", WORKS["ref-0002"]), "<PubmedArticleSet/>", efetch("28379789", WORKS["ref-0002"]).replace("<ArticleTitle>", "<ArticleTitleX>").replace("</ArticleTitle>", "</ArticleTitleX>")];
  for (const [i, body] of efetches.entries()) await run.m("agent_lookup_result", { document: b.doc, state: b.state, lookup_id: record.request.id, response: complete(body) }, `efetch ${i}`);
  await b.lookup(record.request.id, replyFor(b.state!, record.request), "the PubMed record");
  await b.ok(btask, "get_reference_sources", { candidateId: pm.id }, "after the record");
  run.check();
});

test("identity: the reviewer's choice stands, a machine identification is not displaced, another copy of the same work", async () => {
  const run = new Run();
  const body = JSON.stringify({ message: { DOI: "10.1234/test-one", title: ["Road markings"], author: [{ family: "Smith" }], published: { "date-parts": [[2020]] } } });
  // The reviewer chose: another candidate is corrected to that choice.
  {
    const agent = new Agent(run, document());
    await indexed(agent);
    const task = await agent.task("prepare", "l1");
    const reply = await agent.ok(task, "resolve_reference", ROAD);
    await agent.lookup(reply.request.id, complete(body));
    const chosen = agent.state!.lookups[0].candidates[0];
    agent.state!.lookups[0].candidates.push({ ...chosen, id: "candidate-other", doi: "10.1234/test-two" });
    await run.fails("agent_choose", { document: agent.doc, state: agent.state, job_id: "j1", candidate_id: chosen.id, reason: " " }, "Select this job candidate with an explicit reviewer reason");
    await run.fails("agent_choose", { document: agent.doc, state: agent.state, job_id: "j1", candidate_id: chosen.id, reason: "x".repeat(4001) }, "Select this job candidate with an explicit reviewer reason");
    await run.fails("agent_choose", { document: agent.doc, state: agent.state, job_id: "j1", candidate_id: "nope", reason: "x" }, "Unknown source candidate");
    await agent.apply("agent_choose", { job_id: "j1", candidate_id: chosen.id, reason: "Synthetic reviewer choice" });
    await agent.rejects(task, "get_reference_sources", { candidateId: "candidate-other" }, `The reviewer selected candidate ${chosen.id} for ref-0001; request its sources with that candidateId.`, true);
    const kept = await agent.ok(task, "get_reference_sources", { candidateId: chosen.id });
    assert.equal(kept.result.binding.status, "reviewer_selected");
    await agent.lookup(kept.request.id, complete(JSON.stringify({ hitCount: 1, resultList: { result: [europepmcRow(WORKS["ref-0001"])] } })), "source metadata keeps the choice");
    assert.equal(agent.state!.jobs[0].bindings["ref-0001"].status, "reviewer_selected");
    const other = fresh(agent.state);
    other.lookups[0].candidates[1].jobId = "j0";
    await run.fails("agent_choose", { document: agent.doc, state: other, job_id: "j1", candidate_id: "candidate-other", reason: "x" }, "Select this job candidate with an explicit reviewer reason");
  }
  // A machine identification is not displaced by an unconfirmed candidate (an English review).
  {
    const agent = new Agent(run, document(), "en");
    await indexed(agent);
    const task = await agent.task("prepare", "l1");
    const reply = await agent.ok(task, "resolve_reference", ROAD);
    await agent.lookup(reply.request.id, complete(body));
    const matched = agent.state!.lookups[0].candidates[0];
    agent.state!.lookups[0].candidates.push({ ...matched, id: "candidate-other", doi: "10.1234/test-two", year: "2021" });
    await agent.ok(task, "get_reference_sources", { candidateId: matched.id });
    assert.equal(agent.state!.jobs[0].bindings["ref-0001"].status, "machine_match");
    await agent.rejects(task, "get_reference_sources", { candidateId: "candidate-other" }, `ref-0001 is already identified as candidate ${matched.id}; request its sources or an offered alternate.`, true);
    // A candidate of another reference, or another job's, belongs to another task.
    const foreign = fresh(agent.state);
    foreign.lookups[0].candidates[1].referenceId = "ref-0002";
    agent.state = foreign;
    await agent.rejects(task, "get_reference_sources", { candidateId: "candidate-other" }, "Candidate belongs to another task");
    foreign.lookups[0].candidates[1] = { ...foreign.lookups[0].candidates[1], referenceId: "ref-0001", jobId: "j0" };
    await agent.rejects(task, "get_reference_sources", { candidateId: "candidate-other" }, "Candidate belongs to another task", false, "another job's candidate");
  }
  // Two works match an entry without a DOI: the cited volume and page pick one; the other is another copy.
  {
    const agent = new Agent(run, document(TOUR));
    await indexed(agent, LINK(agent.doc, "l1", { referenceIds: ["ref-0002"] }));
    const task = await agent.task("prepare", "l1");
    const reply = await agent.ok(task, "resolve_reference", FIELDS["ref-0002"]);
    const w = WORKS["ref-0002"];
    await agent.lookup(reply.request.id, complete(JSON.stringify({ message: { items: [crossrefWork({ ...w, doi: "10.5555/synthetic-b", volume: "12", page: "1-5" }), crossrefWork(w)] } })));
    const [copy, cited] = agent.state!.lookups[0].candidates;
    const first = await agent.ok(task, "get_reference_sources", { candidateId: copy.id }, "another copy first");
    assert.equal(first.result.binding.reason, "같은 서지의 다른 판입니다. 원고가 인용한 권·쪽은 다른 후보와 일치합니다.");
    const second = await agent.ok(task, "get_reference_sources", { candidateId: cited.id }, "the cited copy");
    assert.equal(second.result.binding.status, "machine_match");
    await agent.rejects(task, "get_reference_sources", { candidateId: copy.id }, `ref-0002 is already identified as candidate ${cited.id}; request its sources or an offered alternate.`, true);
    // Neither locates: the reviewer chooses.
    const neither = new Agent(run, document(TOUR), "en");
    await indexed(neither, LINK(neither.doc, "l1", { referenceIds: ["ref-0002"] }));
    const t2 = await neither.task("prepare", "l1");
    const r2 = await neither.ok(t2, "resolve_reference", FIELDS["ref-0002"]);
    await neither.lookup(r2.request.id, complete(JSON.stringify({ message: { items: [crossrefWork({ ...w, doi: "10.5555/a", volume: "9", page: "9" }), crossrefWork({ ...w, doi: "10.5555/b", volume: "8", page: "8" })] } })));
    const both = await neither.ok(t2, "get_reference_sources", { candidateId: neither.state!.lookups[0].candidates[0].id }, "ambiguous");
    assert.equal(both.result.binding.status, "needs_confirmation");
    await neither.ok(t2, "finish_reference_preparation", { summary: "후보 둘", limits: "선택 필요" }, "an identity checkpoint");
    const cp = neither.state!.jobs[0].checkpoint;
    assert.equal(cp.kind, "identity");
    await run.fails("agent_checkpoint_action", { document: neither.doc, state: neither.state, job_id: "j1", checkpoint_id: cp.id, choice: "use_available", reason: "좁힌다" },
      "A current checkpoint, permitted choice and reviewer reason are required");
    const narrowed = fresh(neither.state);
    narrowed.jobs[0].checkpoint.actions.push("use_available");
    await run.fails("agent_checkpoint_action", { document: neither.doc, state: narrowed, job_id: "j1", checkpoint_id: cp.id, choice: "use_available", reason: "좁힌다" },
      "Resolve identity before narrowing the source scope");
    await run.fails("agent_resume", { document: neither.doc, state: neither.state, job_id: "j1", checkpoint_id: cp.id }, "Provide materials, confirm identity, or explicitly defer first");
    await neither.apply("agent_choose", { job_id: "j1", candidate_id: neither.state!.lookups[0].candidates[1].id, reason: "권과 쪽을 대조했다." }, "the reviewer chooses");
    await neither.apply("agent_resume", { job_id: "j1", checkpoint_id: cp.id }, "resume after the choice");
    const again = await neither.task("prepare", "l1");
    await neither.ok(again, "get_reference_sources", { candidateId: neither.state!.lookups[0].candidates[1].id }, "the chosen candidate's sources");
  }
  run.check();
});

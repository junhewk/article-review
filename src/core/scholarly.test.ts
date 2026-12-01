/**
 * Stage 6b against the Python core: scholarly.py's plans, URLs, reply normalization, source
 * results and its transport (fetch and the clock stubbed here, httpx.stream and time stubbed in
 * the oracle, so neither side reaches the network or waits).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { oracleRaw } from "./oracle.ts";
import { CorrectableToolInput, ReviewError } from "./errors.ts";
import { dumps } from "./compat/json.ts";
import * as s from "./scholarly.ts";

type Obj = Record<string, any>;
type Got = { json?: string; error?: string; type?: string; details?: string };
const text = (v: unknown) => dumps(v, { ensureAscii: false });
/** Python errors whose text is the parser's own (expat's), compared by kind only. */
const LOOSE = new Set(["ParseError", "EntitiesForbidden", "InvalidURL"]);

async function mine(run: () => unknown): Promise<Got> {
  try {
    return { json: text(await run()) };
  } catch (e) {
    if (e instanceof CorrectableToolInput) return { error: e.message, type: "CorrectableToolInput", details: text(e.details) };
    if (e instanceof ReviewError) return { error: e.message, type: "ReviewError" };
    if (e instanceof s.PyError) return LOOSE.has(e.kind) ? { type: e.kind } : { error: e.message, type: e.kind };
    return { type: "other", error: String(e) };
  }
}
const theirs = (r: any): Got => "json" in r ? { json: r.json }
  : r.type === "CorrectableToolInput" ? { error: r.error, type: r.type, details: text(r.details) }
    : LOOSE.has(r.type) ? { type: r.type } : { error: r.error, type: r.type };

type Case = { label: string; fn: string; args: unknown[]; run: () => unknown };
/** Every case in one oracle call; each compares as Python's JSON bytes, or as its error. */
async function compare(cases: Case[]): Promise<Got[]> {
  const got: Got[] = [];
  for (const c of cases) got.push(await mine(c.run));
  const want = oracleRaw(cases.map(c => ({ op: "core", module: "scholarly", function: c.fn, args: c.args }))).map(theirs);
  cases.forEach((c, i) => assert.deepEqual(got[i], want[i], c.label));
  return got;
}
const call = (fn: string, ...args: unknown[]): Case => ({ label: `${fn} ${text(args).slice(0, 160)}`, fn, args, run: () => (s as any)[camel(fn)](...args) });
const camel = (name: string) => ({ arxiv_id: "arxivId", source_plan: "sourcePlan", source_result: "sourceResult" } as Record<string, string>)[name] ?? name;

// ---------------------------------------------------------------------------------------------

const ENTRIES: [string, Obj, Obj][] = [
  ["DOI in text", { reference_id: "ref-0001", text: "Smith J. Road markings. Test Journal. 2020;1:1-3. doi:10.1234/Test-One." }, { title: "Road markings", author: "Smith J", year: "2020" }],
  ["DOI list wins", { reference_id: "ref-0002", dois: ["https://doi.org/10.5555/ABC;"], text: "Jones K. Navigation. 2021. 10.9999/other" }, { title: "Navigation", author: "Jones", year: "2021" }],
  ["bioRxiv DOI", { reference_id: "r3", text: "Lee H. Cells. bioRxiv 2020. doi:10.1101/2020.01.01.123456" }, { title: "Cells", author: "Lee H", year: "2020" }],
  ["arXiv with version", { reference_id: "ref1", text: "Vaswani. Attention. 2017. arXiv:1706.03762v2" }, { title: "Attention", author: "Vaswani", year: "2017" }],
  ["arXiv URL, old style", { reference_id: "r5", text: "Witten E. Strings. 1998. https://arxiv.org/abs/hep-th/9802150v3" }, { title: "Strings", author: "Witten E", year: "1998" }],
  ["arXiv DOI with version", { reference_id: "r6", text: "Doe A. Deep nets. 2021. https://doi.org/10.48550/arXiv.2101.00001v2" }, { title: "Deep nets", author: "Doe A", year: "2021" }],
  ["arXiv DOI and an arXiv id", { reference_id: "r7", text: "Doe A. Deep. 2021. 10.48550/ARXIV.2101.00001 arXiv : 2101.00001v4" }, { title: "", author: "", year: "" }],
  ["title only, Hangul", { reference_id: "ref-0003", text: "김철수. 도로 표지와 \"길찾기\": 한국의 사례 연구. 교통학회지. 2019;3:1-4." }, { title: " 도로 표지와 \"길찾기\": 한국의 사례 연구 ", author: "김철수", year: "2019" }],
  ["title only, emoji and quotes", { reference_id: "r9", text: "O'Neil P, \"Quoted\" Q. 😀 Emoji in titles: a \"study\" of 𝒜-sets and co-occurrence. 2018." },
    { title: "😀 Emoji in titles: a \"study\" of 𝒜-sets and co-occurrence", author: "O'Neil P, \"Quoted\" Q", year: "2018" }],
  ["title only, PubMed words", { reference_id: "r10", text: "Elwyn G, et al. Shared decision making: a model for clinical practice. J Gen Intern Med. 2012;27(10):1361-7." },
    { title: "Shared decision making: a model for clinical practice", author: "Elwyn G", year: "2012" }],
  ["long title, 18 words", { reference_id: "r11", text: Array.from({ length: 25 }, (_, i) => `word${i}`).join(" ") + ". 2000." }, { title: Array.from({ length: 25 }, (_, i) => `word${i}`).join(" "), author: "", year: "2000" }],
  ["Arabic-Indic year", { reference_id: "r12", text: "Author. A title of some length. ٢٠٢٠." }, { title: "A title of some length", author: "", year: "٢٠٢٠" }],
  ["short words only", { reference_id: "r13", text: "Ab cd ef gh. 1999." }, { title: "Ab cd ef gh", author: "", year: "1999" }],
  ["title too short", { reference_id: "r14", text: "Kim. Data. 2020." }, { title: "Data", author: "Kim", year: "2020" }],
  ["mis-copied title", { reference_id: "r15", text: "Kim. Data sets. 2020." }, { title: "Datasets", author: "Kim", year: "2020" }],
  ["field not a str", { reference_id: "r16", text: "Kim. Data sets. 2020." }, { title: "Data sets", author: 5, year: "2020" }],
  ["field too long", { reference_id: "r17", text: "x".repeat(400) }, { title: "x".repeat(301) }],
  ["fields missing", { reference_id: "r18", text: "A text with a title in it" }, {}],
  ["dois a str", { reference_id: "r19", dois: "10.1/x", text: "Some title here" }, { title: "Some title here" }],
  ["dois a dict", { reference_id: "r20", dois: { a: 1 }, text: "Some title here" }, { title: "Some title here" }],
  ["text not a str", { reference_id: "r21", text: ["Some title"] }, { title: "Some title" }],
  ["no reference_id", { text: "Smith. Road markings. 2020. doi:10.1234/x" }, { title: "Road markings" }],
  ["no text", { reference_id: "r23" }, { title: "" }],
];

test("doi, norm and arxiv_id on varied values match Python", async () => {
  const values = ["HTTPS://DOI.ORG/10.1234/ABC.", "https://doi.org/10.1234/abc.,;", "http://doi.org/10.5/x;", null, "", 0, 5, 2.5, true, ["10.1/x"], { a: "B" }, "İSTANBUL ΣΑΣ", "😀 Émile 하ᅡ"];
  const texts = ["arXiv:1706.03762v7", "ARXIV : 1234.56789", "see arxiv.org/pdf/math.GT/0309136v2 for", "10.48550/arXiv.2101.00001", "arxiv:12345.6789", "none", "arxiv.org/abs/hep-th/9802150"];
  await compare([
    ...values.map(v => call("doi", v)), ...values.map(v => call("norm", v)), ...texts.map(t => call("arxiv_id", t)), call("arxiv_id", 5),
  ]);
});

test("fields and query plans for every provider and search mode, with byte-identical URLs", async () => {
  const got = await compare(ENTRIES.flatMap(([label, entry, params]) => [
    { ...call("fields", entry, params), label: `fields: ${label}` },
    { ...call("plans", entry, params), label: `plans: ${label}` },
  ]));
  // fetch's URL parser must send each URL exactly as planned.
  for (const g of got) {
    if (!g.json?.startsWith("[")) continue;
    for (const plan of JSON.parse(g.json)) assert.equal(new URL(plan.url).href, plan.url);
  }
  const providers = new Set(got.flatMap(g => g.json?.startsWith("[") ? JSON.parse(g.json).map((p: Obj) => p.provider) : []));
  assert.deepEqual([...providers].sort(), ["arxiv", "biorxiv", "crossref", "datacite", "europepmc", "medrxiv", "openalex", "pubmed"]);
});

// ---------------------------------------------------------------------------------------------
// Replies.

const work = (over: Obj = {}) => ({
  indexed: { "date-parts": [[2026, 10, 15]] }, DOI: "10.1234/TEST-ONE", type: "journal-article", title: ["Road markings: a field study"],
  author: [{ given: "J", family: "Smith", sequence: "first", affiliation: [] }, { family: "Other" }, { name: "Road Safety Consortium" }],
  published: { "date-parts": [[2020, 5, 1]] }, "published-print": { "date-parts": [[2020, 6]] }, issued: { "date-parts": [[2020]] },
  "container-title": ["Test Journal"], "short-container-title": ["Test J"], ISSN: ["1234-5678"], volume: "12", issue: "3", page: "45-67",
  abstract: "<jats:title>Abstract</jats:title><jats:p>Signs <jats:italic>helped</jats:italic> &amp; navigation   in one setting.</jats:p>",
  relation: { "is-preprint-of": [{ "id-type": "doi", id: "10.1101/x", "asserted-by": "subject" }] }, ...over,
});
const openalexWork = (over: Obj = {}) => ({
  id: "https://openalex.org/W1", display_name: "Road markings", doi: "https://doi.org/10.1234/TEST-ONE", type: "article", publication_year: 2020,
  publication_date: "2020-05-01", authorships: [{ author: { display_name: "J Smith" } }, { author: { display_name: "K Other" } }],
  abstract_inverted_index: { Signs: [0], helped: [1, 3], navigation: [2] }, ids: { pmcid: "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12345" },
  primary_location: { source: { display_name: "Test Journal", issn: ["1234-5678"] } }, biblio: { volume: "12", issue: "3", first_page: "45", last_page: "67" }, ...over,
});
const datacite = (over: Obj = {}) => ({
  id: "10.48550/arxiv.1706.03762", type: "dois", attributes: { doi: "10.48550/ARXIV.1706.03762", titles: [{ title: "Attention Is All You Need" }],
    creators: [{ name: "Vaswani, Ashish", nameType: "Personal" }, { name: "Shazeer, Noam" }], publicationYear: 2017,
    descriptions: [{ description: "Other", descriptionType: "Other" }, { description: "The dominant models...", descriptionType: "Abstract" }],
    types: { resourceTypeGeneral: "Preprint" }, relatedIdentifiers: [{ relationType: "IsVersionOf", relatedIdentifier: "10.1/x" }], ...over },
});
const epmc = (over: Obj = {}) => ({
  id: "123", source: "MED", pmid: "123", pmcid: "PMC12345", title: "Road markings.", authorString: "Smith J, Other K.", pubYear: "2020",
  abstractText: "Signs helped navigation in one setting.", doi: "10.1234/test-one", pageInfo: "45-67", firstPublicationDate: "2020-05-01",
  journalInfo: { volume: "12", issue: "3", journal: { title: "Test Journal", medlineAbbreviation: "Test J" } }, authorList: { author: [{ fullName: "Smith J" }] }, ...over,
});
const preprint = (over: Obj = {}) => ({ doi: "10.1101/2020.01.01.123456", title: "Synthetic preprint", authors: "Smith, J.; Doe, A.", date: "2020-01-01",
  version: "2", abstract: "An abstract.", published: "NA", ...over });
const J = (v: unknown) => JSON.stringify(v);

const REPLIES: [string, string][] = [
  ["crossref", J({ status: "ok", message: work() })],
  ["crossref", J({ message: { items: Array.from({ length: 6 }, (_, i) => work({ DOI: `10.1234/item-${i}`, title: [`Item ${i} 😀`] })) } })],
  ["crossref", J({ message: { items: [] } })],
  ["crossref", J({ message: work({ abstract: undefined, author: undefined, published: undefined, type: undefined, relation: undefined }) })],
  ["crossref", J({ message: work({ published: null }) })],
  ["crossref", J({ message: work({ published: { "date-parts": [] } }) })],
  ["crossref", J({ message: work({ published: [1] }) })],
  ["crossref", J({ message: work({ title: [] }) })],
  ["crossref", J({ message: work({ title: undefined }) })],
  ["crossref", J({ message: work({ title: [5] }) })],
  ["crossref", J({ message: work({ title: ["   "] }) })],
  ["crossref", J({ message: work({ title: ["x".repeat(4001)] }) })],
  ["crossref", J({ message: work({ DOI: null }) })],
  ["crossref", J({ message: work({ DOI: 5 }) })],
  ["crossref", J({ message: work({ author: [{ given: 5, family: "x" }] }) })],
  ["crossref", J({ message: work({ author: [{ name: 5 }] }) })],
  ["crossref", J({ message: work({ author: [{ name: "N", given: 5 }] }) })],
  ["crossref", J({ message: work({ author: "abc" }) })],
  ["crossref", J({ message: work({ author: 5 }) })],
  ["crossref", J({ message: work({ published: { "date-parts": [[2020.5]] } }) })],
  ["crossref", J({ message: work({ published: { "date-parts": [[true]] } }) })],
  ["crossref", J({ message: [1] })],
  ["crossref", J({ message: { items: "abc" } })],
  ["crossref", J({ message: { items: { a: 1 } } })],
  ["crossref", J({ status: "ok" })],
  ["crossref", J({ status: "failed", errors: [{ message: "x" }] })],
  ["crossref", J({ error: "x" })],
  ["crossref", J([work()])],
  ["crossref", "Resource not found."],
  ["crossref", ""],
  ["crossref", "  \n "],
  ["crossref", '{"message": {"DOI": "10.1/a", "title": ["T"], "volume": NaN, "issue": Infinity, "page": -Infinity}}'],
  ["crossref", '{"message": {"DOI": "10.1/a", "DOI": "10.1/b", "title": ["T"], "__proto__": {"x": 1}}}'],
  ["crossref", '\ufeff{"message": {}}'],
  ["crossref", '{"message": {}} trailing'],
  ["crossref", '{"message": {"DOI": "10.1/a", "title": ["\\ud83d\\ude00 pair"]}}'],
  ["crossref", '{"message": {"DOI": "10.1/a", "title": ["lone \\udc00 low"]}}'],
  ["crossref", '{"message": {"DOI": "10.1/a", "title": ["lone \\ud83d\\u0041 then two \\udc00\\udc01"]}}'],
  ["crossref", '{"a": 1,}'],
  ["crossref", '[1,]'],
  ["crossref", '{"한국어": "값", "x": 😀}'],
  ["crossref", '{"t": "😀😀"\n , "u": tru}'],
  ["crossref", '{"t": "unterminated'],
  ["crossref", '{"t": "bad \\x escape"}'],
  ["crossref", '{"t": "bad \\u12G4 escape"}'],
  ["crossref", '{"t": "end \\u004'],
  ["crossref", '{"t": "\\ud83d\\uZZZZ"}'],
  ["crossref", '{"t": "control \u0001 char"}'],
  ["crossref", '{"t" 1}'],
  ["crossref", '{"t": 1 "u": 2}'],
  ["crossref", '{1: 2}'],
  ["crossref", '[1 2]'],
  ["crossref", '-'],
  ["crossref", '01'],
  ["crossref", '{"n": 1.5e3, "m": -0, "big": 1e400, "e": 1E+2}'],
  ["crossref", '{"message": {"DOI": "10.1/a", "title": ["T"], "volume": ' + "9".repeat(4301) + "}}"],
  ["openalex", J(openalexWork())],
  ["openalex", J({ meta: { count: 7 }, results: Array.from({ length: 7 }, (_, i) => openalexWork({ id: `https://openalex.org/W${i}`, display_name: `Work ${i}` })) })],
  ["openalex", J({ meta: {}, results: [] })],
  ["openalex", J({ meta: {} })],
  ["openalex", J(openalexWork({ primary_location: null, ids: {}, biblio: {}, doi: null, abstract_inverted_index: null }))],
  ["openalex", J(openalexWork({ primary_location: { source: null } }))],
  ["openalex", J(openalexWork({ primary_location: [1] }))],
  ["openalex", J(openalexWork({ ids: null }))],
  ["openalex", J(openalexWork({ ids: { pmcid: 5 } }))],
  ["openalex", J(openalexWork({ biblio: { first_page: 45, last_page: "67" } }))],
  ["openalex", J(openalexWork({ authorships: [{}] }))],
  ["openalex", J(openalexWork({ authorships: [{ author: { display_name: null } }] }))],
  ["openalex", J(openalexWork({ abstract_inverted_index: { a: [0], b: [2] } }))],
  ["openalex", J(openalexWork({ id: "" }))],
  ["datacite", J({ data: datacite() })],
  ["datacite", J({ data: [datacite(), datacite({ doi: "10.5281/zenodo.1", titles: [{ title: "Data set" }], descriptions: [], creators: [] })] })],
  ["datacite", J({ data: [] })],
  ["datacite", J({ data: datacite({ titles: [] }) })],
  ["datacite", J({ data: { id: "x" } })],
  ["datacite", J({ data: datacite({ descriptions: ["x"] }) })],
  ["datacite", J({ data: datacite({ descriptions: [{ descriptionType: "Abstract" }] }) })],
  ["datacite", J({ data: datacite({ descriptions: [{ descriptionType: "Abstract", description: ["a", "b"] }] }) })],
  ["datacite", J({ data: datacite({ publicationYear: null, types: null }) })],
  ["datacite", J({ data: datacite({ creators: [{ givenName: "x" }] }) })],
  ["datacite", J({ errors: [{ status: "404", title: "The resource you are looking for doesn't exist." }] })],
  ["europepmc", J({ version: "6.9", hitCount: 2, resultList: { result: [epmc(), epmc({ source: "PPR", id: "PPR1", pmid: undefined, pmcid: undefined, journalInfo: undefined, authorString: null })] } })],
  ["europepmc", J({ hitCount: 0, resultList: { result: [] } })],
  ["europepmc", J({ hitCount: "12", resultList: { result: [] } })],
  ["europepmc", J({ hitCount: " 1_0 ", resultList: { result: [] } })],
  ["europepmc", J({ hitCount: "abc", resultList: { result: [] } })],
  ["europepmc", J({ hitCount: "1.5", resultList: { result: [] } })],
  ["europepmc", J({ hitCount: null, resultList: { result: [] } })],
  ["europepmc", J({ hitCount: 2.7, resultList: { result: [] } })],
  ["europepmc", '{"hitCount": NaN, "resultList": {"result": []}}'],
  ["europepmc", '{"hitCount": Infinity, "resultList": {"result": []}}'],
  ["europepmc", J({ hitCount: 1 })],
  ["europepmc", J({ hitCount: 1, resultList: { result: [epmc({ source: 5 })] } })],
  ["europepmc", J({ hitCount: 1, resultList: { result: [epmc({ id: 5 })] } })],
  ["europepmc", J({ hitCount: 1, resultList: { result: [epmc({ authorString: 5 })] } })],
  ["europepmc", J({ hitCount: 1, resultList: { result: [epmc({ journalInfo: null })] } })],
  ["europepmc", J({ hitCount: 1, resultList: { result: [epmc({ title: undefined })] } })],
  ["pubmed", J({ header: { type: "esearch" }, esearchresult: { count: "2", idlist: ["41817342", "34511156"] } })],
  ["pubmed", J({ esearchresult: { count: "0", idlist: [], errorlist: { phrasesnotfound: ["The"] } } })],
  ["pubmed", J({ esearchresult: { ERROR: "Invalid query" } })],
  ["pubmed", J({ esearchresult: { error: "" , idlist: ["1"] } })],
  ["pubmed", J({ esearchresult: { idlist: [5] } })],
  ["pubmed", J({ esearchresult: { idlist: "12" } })],
  ["pubmed", J({ esearchresult: { idlist: null } })],
  ["pubmed", J({ esearchresult: [] })],
  ["pubmed", J({})],
  ["biorxiv", J({ messages: [{ status: "ok" }], collection: [preprint(), preprint({ version: "1", authors: "" })] })],
  ["medrxiv", J({ messages: [{ status: "ok" }], collection: [{ preprint_doi: "10.1101/2020.01.01.12345", preprint_title: "Synthetic preprint", preprint_authors: "Smith", preprint_date: "2020-01-01", published_doi: "10.5555/published" }] })],
  ["medrxiv", J({ messages: [{ status: "no posts found" }], collection: [] })],
  ["medrxiv", J({ messages: [], collection: [] })],
  ["medrxiv", J({ messages: [{ status: "ok" }], collection: [preprint({ authors: 5 })] })],
  ["unknown", J({ a: 1 })],
];

const atom = (entries: string, extra = "") => `<?xml version='1.0' encoding='UTF-8'?>
<feed xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/" xmlns:arxiv="http://arxiv.org/schemas/atom" xmlns="http://www.w3.org/2005/Atom">
  <id>https://arxiv.org/api/x</id><title>arXiv Query</title>${extra}${entries}</feed>`;
const atomEntry = (id: string, over: Obj = {}) => `<entry><id>${id}</id>${over.title ?? "<title>Attention Is\n  All You Need</title>"}
  <author><name>Ashish Vaswani</name></author><author><name>Noam Shazeer</name><arxiv:affiliation>Google</arxiv:affiliation></author><author></author>
  <published>${over.published ?? "2017-06-12T17:57:34Z"}</published><summary>  Synthetic &amp; abstract  </summary>${over.extra ?? ""}</entry>`;
const ATOM: string[] = [
  atom(atomEntry("http://arxiv.org/abs/1706.03762v7", { extra: "<arxiv:doi>10.5555/Published.</arxiv:doi><arxiv:journal_ref>NeurIPS 2017</arxiv:journal_ref>" })
    + atomEntry("http://arxiv.org/abs/hep-th/9802150v3", { title: "<title>한국어 😀 &lt;title&gt;</title>" }), "<opensearch:totalResults>2</opensearch:totalResults>"),
  atom("", "<opensearch:totalResults>0</opensearch:totalResults>"),
  atom(""),
  atom(Array.from({ length: 6 }, (_, i) => atomEntry(`http://arxiv.org/abs/2101.0000${i}v1`)).join("")),
  atom(atomEntry("http://arxiv.org/api/errors#incorrect_id_format_for_1234")),
  atom(atomEntry("http://arxiv.org/abs/1706.03762", { title: "" })),
  atom(atomEntry("http://arxiv.org/abs/1706.03762", { title: "<title/>" })),
  atom(atomEntry("http://arxiv.org/abs/1706.03762", { published: "" })),
  "<feed><entry/></feed>",
  '<?xml version="1.0"?><html><body>Rate exceeded</body></html>',
  "Rate exceeded.",
  "junk <feed xmlns=\"http://www.w3.org/2005/Atom\"/>",
  '<feed xmlns="http://www.w3.org/2005/Atom"><entry></feed>',
  '<!DOCTYPE feed [<!ENTITY x "y">]><feed xmlns="http://www.w3.org/2005/Atom">&x;</feed>',
  '<feed xmlns="http://www.w3.org/2005/Atom"><title>&nbsp;</title></feed>',
  "\ufeff" + atom("", "<opensearch:totalResults>0</opensearch:totalResults>"),
  atom(atomEntry("http://arxiv.org/abs/1706.03762v1", { title: "<title>Line\r\nends\rhere</title>" })),
  atom(atomEntry("http://arxiv.org/abs/1706.03762v1", { title: "<title><![CDATA[A <b>bold</b>]]> &#xD55C;&#65;</title>" })),
  '<feed xmlns="http://www.w3.org/2005/Atom"/>junk',
  '<feed xmlns="http://www.w3.org/2005/Atom"/><!-- a comment --> <?pi x?>',
  '<feed xmlns="http://www.w3.org/2005/Atom"></entry>',
  '<feed xmlns="http://www.w3.org/2005/Atom"><x:a/></feed>',
  '<feed xmlns="http://www.w3.org/2005/Atom" a="1" a="2"/>',
  '<feed xmlns="http://www.w3.org/2005/Atom">&#0;</feed>',
  '<feed xmlns="http://www.w3.org/2005/Atom">\u0001</feed>',
  '<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/abs/1</id><title>T</title></entry><entry><id>x</id></entry></feed>',
  '<a:feed xmlns:a="http://www.w3.org/2005/Atom"><a:entry><a:id>http://arxiv.org/abs/2</a:id><a:title>Prefixed</a:title></a:entry></a:feed>',
  '<?xml version="1.0" encoding="ISO-8859-1"?><feed xmlns="http://www.w3.org/2005/Atom"><opensearch:totalResults xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">0</opensearch:totalResults></feed>',
  '  <feed xmlns="http://www.w3.org/2005/Atom"><totalResults xmlns="http://a9.com/-/spec/opensearch/1.1/">0</totalResults></feed>',
  '',
];

test("normalize: each provider's replies, malformed ones and JSON errors match Python", async () => {
  await compare([...REPLIES, ...ATOM.map(b => ["arxiv", b] as [string, string])].map(([provider, body]) => call("normalize", provider, body)));
  await compare([call("normalize", "crossref", null), call("normalize", "arxiv", null)]);
});

// ---------------------------------------------------------------------------------------------
// Source plans and results.

const CANDIDATES: unknown[] = [
  { id: "c1", doi: "10.1234/One", title: "Road markings" },
  { id: "c2", doi: "https://doi.org/10.1136/BMJ.N71.", pmcid: "PMC8005924" },
  { id: "c3", pmid: "28379789", needsMetadata: true, doi: "" },
  { id: "c4", pmid: "1", needsMetadata: true, doi: "10.1/x", pmcid: "PMC1" },
  { id: "c5", doi: "", pmcid: "pmc123" },
  { id: "c6", doi: "10.1/x", pmcid: "PMC123\n" },
  { id: "c7", doi: "10.1/x", pmcid: null },
  { id: "c8", doi: "10.1/한글 😀" },
  { id: "c9", pmid: 5, needsMetadata: true },
  { doi: "10.1/x" },
  { id: "c11" },
  "not a candidate",
];

const pubmedXml = (over: Obj = {}) => `<?xml version="1.0" ?>
<!DOCTYPE PubmedArticleSet PUBLIC "-//NLM//DTD PubMedArticle, 1st January 2025//EN" "https://dtd.nlm.nih.gov/ncbi/pubmed/out/pubmed_250101.dtd">
<PubmedArticleSet>
<PubmedArticle><MedlineCitation Status="MEDLINE" Owner="NLM"><PMID Version="1">${over.pmid ?? "28379789"}</PMID>
<Article PubModel="Print"><Journal><ISSN IssnType="Electronic">1234-5678</ISSN><JournalIssue CitedMedium="Internet"><Volume>12</Volume><Issue>3</Issue>
<PubDate><Year>2017</Year><Month>Apr</Month></PubDate></JournalIssue><Title>Test Journal</Title><ISOAbbreviation>Test J</ISOAbbreviation></Journal>
${over.title ?? "<ArticleTitle>Physicians, <i>not</i> conscripts — conscientious objection.</ArticleTitle>"}
<Pagination><MedlinePgn>45-67</MedlinePgn></Pagination><ELocationID EIdType="doi" ValidYN="Y">10.1/x</ELocationID><ELocationID EIdType="pii" ValidYN="Y">S0001</ELocationID>
<Abstract><AbstractText Label="BACKGROUND">First <b>part</b>.</AbstractText><AbstractText Label="RESULTS">Second part.</AbstractText></Abstract>
<AuthorList CompleteYN="${over.complete ?? "N"}"><Author ValidYN="Y"><LastName>Stahl</LastName><ForeName>Ronit Y</ForeName></Author><Author><CollectiveName>Study Group</CollectiveName></Author><Author><LastName>Only</LastName></Author></AuthorList>
<ArticleDate DateType="Electronic"><Year>2017</Year><Month>04</Month><Day>05</Day></ArticleDate><ArticleDate><Year>2016</Year></ArticleDate></Article></MedlineCitation>
<PubmedData><ArticleIdList><ArticleId IdType="pubmed">28379789</ArticleId><ArticleId IdType="doi">${over.doi ?? "10.1056/NEJMsb1612472."}</ArticleId>${over.pmc ?? '<ArticleId IdType="pmc">PMC5555</ArticleId>'}</ArticleIdList>
<ReferenceList><Reference><ArticleIdList><ArticleId IdType="doi">10.1234/other</ArticleId></ArticleIdList></Reference></ReferenceList></PubmedData></PubmedArticle>
</PubmedArticleSet>`;

const jats = (over: Obj = {}) => `${over.wrap ? '<?xml version="1.0"  ?><!DOCTYPE pmc-articleset PUBLIC "-//NLM//DTD ARTICLE SET 2.0//EN" "https://dtd.nlm.nih.gov/ncbi/pmc/articleset/nlm-articleset-2.0.dtd"><pmc-articleset>' : ""}<article xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:mml="http://www.w3.org/1998/Math/MathML" article-type="research-article" xml:lang="en">
<front><journal-meta><journal-title-group><journal-title>Test Journal</journal-title-group></journal-title-group></journal-meta>
<article-meta><article-id pub-id-type="pmid">123</article-id><article-id pub-id-type="doi">${over.doi ?? "10.1234/Test-One"}</article-id>
<title-group>${over.title ?? "<article-title>Road <italic>markings</italic>: a field study</article-title>"}</title-group>
<pub-date pub-type="epub"><day>1</day><month>5</month><year>2020</year></pub-date><pub-date publication-format="print"><year>2020</year></pub-date><pub-date><year>2019</year></pub-date></article-meta></front>
<body>${over.body ?? `<sec><title>Introduction</title><p>Signs helped <xref ref-type="bibr" rid="b1">1</xref> navigation in one setting.</p>
<p>Second <list><list-item><p>nested item</p></list-item></list> paragraph with <inline-formula><mml:math><mml:mi>x</mml:mi></mml:math></inline-formula>.</p></sec>
<table-wrap id="t1"><label>Table 1</label><caption><title>Results</title><p>Mean values.</p></caption><table><thead><tr><th>Group</th><th>Mean</th></tr></thead>
<tbody><tr><td>A</td><td>1.5</td></tr><tr><th>Total</th><td>3</td></tr><tr><td> B <bold>x</bold> </td><td/></tr></tbody></table><table-wrap-foot><fn><p>SD in brackets.</p></fn></table-wrap-foot></table-wrap>
<fig id="f1"><label>Figure 1</label><caption><p>A figure.</p></caption><graphic xlink:href="f1.jpg"/></fig>
<table-wrap><table><tr><td>headless</td></tr></table></table-wrap><fig><caption><title>Results</title></caption></fig>`}</body>
<back><supplementary-material id="s1"><label>Supplement</label><media xlink:href="s1.pdf"/></supplementary-material><supplementary-material/></back></article>${over.wrap ? "</pmc-articleset>" : ""}`;

const SOURCE: [Obj, string, Obj][] = [
  [{ kind: "source-metadata" }, J({ hitCount: 1, resultList: { result: [epmc()] } }), { id: "c1", doi: "10.1234/Test-One", abstract: null, title: "Road markings" }],
  [{ kind: "source-metadata" }, J({ hitCount: 1, resultList: { result: [epmc()] } }), { id: "c1", doi: "10.1234/test-one", abstract: "Kept." }],
  [{ kind: "source-metadata" }, J({ hitCount: 2, resultList: { result: [epmc(), epmc({ id: "124" })] } }), { id: "c1", doi: "10.1234/test-one" }],
  [{ kind: "source-metadata" }, J({ hitCount: 0, resultList: { result: [] } }), { id: "c1" }],
  [{ kind: "source-metadata" }, J({ hitCount: 1, resultList: { result: [epmc()] } }), { id: "c1" }],
  [{ kind: "locations" }, J({ doi: "10.5555/TEST", is_oa: true, oa_locations: [{ url_for_pdf: "https://publisher.invalid/full.pdf", url: "https://publisher.invalid/", version: "submittedVersion", license: "cc-by" }, { url: "https://repo.invalid/x" }, {}] }), { doi: "10.5555/test" }],
  [{ kind: "locations" }, J({ doi: "10.5555/test", is_oa: false, oa_locations: Array.from({ length: 25 }, (_, i) => ({ url: `https://r.invalid/${i}` })) }), { doi: "10.5555/test" }],
  [{ kind: "locations" }, J({ doi: "10.5555/other", is_oa: true, oa_locations: [] }), { doi: "10.5555/test" }],
  [{ kind: "locations" }, J({ doi: "10.5555/test", oa_locations: [] }), { doi: "10.5555/test" }],
  [{ kind: "locations" }, J([1]), { doi: "10.5555/test" }],
  [{ kind: "locations" }, "not json", { doi: "10.5555/test" }],
  [{ kind: "pubmed-record" }, pubmedXml(), { id: "c", pmid: "28379789", needsMetadata: true, title: "PMID 28379789", extra: 1 }],
  [{ kind: "pubmed-record" }, pubmedXml({ complete: "Y", pmc: "" }), { id: "c", pmid: "28379789" }],
  [{ kind: "pubmed-record" }, pubmedXml({ complete: "maybe", doi: "" }), { id: "c", pmid: "28379789" }],
  [{ kind: "pubmed-record" }, pubmedXml(), { id: "c", pmid: "1" }],
  [{ kind: "pubmed-record" }, pubmedXml(), { id: "c", pmid: 28379789 }],
  [{ kind: "pubmed-record" }, pubmedXml({ title: "" }), { id: "c", pmid: "28379789" }],
  [{ kind: "pubmed-record" }, "<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID>1</PMID><Article><ArticleTitle>Title</ArticleTitle></Article></MedlineCitation><PubmedData><ReferenceList><Reference><ArticleIdList><ArticleId IdType=\"doi\">10.1234/other</ArticleId></ArticleIdList></Reference></ReferenceList></PubmedData></PubmedArticle></PubmedArticleSet>", { id: "c", pmid: "1" }],
  [{ kind: "pubmed-record" }, "<PubmedArticleSet/>", { id: "c", pmid: "1" }],
  [{ kind: "pubmed-record" }, "<PubmedArticleSet><PubmedArticle", { id: "c", pmid: "1" }],
  [{ kind: "fulltext" }, jats(), { id: "c1", doi: "10.1234/test-one", title: "Road markings: a field study" }],
  [{ kind: "fulltext" }, jats({ wrap: true }), { id: "c1", doi: "https://doi.org/10.1234/TEST-ONE", title: "Other title" }],
  [{ kind: "fulltext" }, jats({ title: "" }), { id: "c1", doi: "10.1234/test-one", title: "x" }],
  [{ kind: "fulltext" }, jats({ doi: "10.1234/other" }), { id: "c1", doi: "10.1234/test-one", title: "x" }],
  [{ kind: "fulltext" }, jats({ body: "" }).replace(/<back>.*<\/back>/s, ""), { id: "c1", doi: "10.1234/test-one", title: "x" }],
  [{ kind: "fulltext" }, jats({ body: "<p>Only text.</p>" }).replace(/<back>.*<\/back>/s, ""), { id: "c1", doi: "10.1234/test-one" }],
  [{ kind: "fulltext" }, '<article><front><article-meta><article-id pub-id-type="doi">10.1234/other</article-id></article-meta></front><body><p>10.1234/one</p></body></article>', { id: "c1", doi: "10.1234/one", pmcid: "PMC1" }],
  [{ kind: "fulltext" }, '<article><front><article-meta><article-id pub-id-type="doi">10.1234/one</article-id></article-meta></front><body><p>10.1234/one</p></body></article>', { id: "c1", doi: "10.1234/one", pmcid: "PMC1", title: "t" }],
  [{ kind: "fulltext" }, "<other/>", { id: "c1", doi: "10.1/x" }],
  [{ kind: "fulltext" }, "<pmc-articleset><article><front/></article></pmc-articleset>", { id: "c1", doi: "" }],
  [{ kind: "fulltext" }, "<article><body><p>unclosed</article>", { id: "c1", doi: "" }],
  [{ kind: "metadata" }, jats(), { id: "c1", doi: "10.1234/test-one", title: "t" }],
  [{}, jats(), { id: "c1" }],
];

test("source plans and source results (Europe PMC, Unpaywall, PubMed EFetch, JATS) match Python", async () => {
  s.setPythonSourceOrder(true);
  try { await compare([...CANDIDATES.map(c => call("source_plan", c)), ...SOURCE.map(([req, body, c]) => ({ ...call("source_result", req, body, c), label: `source_result ${req.kind} ${text(c)}` }))]); }
  finally { s.setPythonSourceOrder(false); }
});

test("full text is asked of PMC before Europe PMC (a change after the port)", () => {
  const plan = s.sourcePlan({ id: "c1", doi: "10.1/x", pmcid: "PMC123" });
  assert.deepEqual(plan.map(p => `${p.provider}:${p.kind}`), ["pmc:fulltext", "europepmc:fulltext", "unpaywall:locations"]);
  s.setPythonSourceOrder(true);
  try { assert.deepEqual(s.sourcePlan({ id: "c1", doi: "10.1/x", pmcid: "PMC123" }).map(p => p.provider), ["europepmc", "pmc", "unpaywall"], "Python's order"); }
  finally { s.setPythonSourceOrder(false); }
});

test("candidate() checks its fields as Python does", async () => {
  await compare([
    call("candidate", "crossref", "10.1/x", " Title ", ["A", "B"], 2020, "abstract"),
    call("candidate", "crossref", "", "Title", [], 2020),
    call("candidate", "crossref", 0, "Title", [], 2020),
    call("candidate", "crossref", ["id"], "Title", [], null, ["a"]),
    call("candidate", "crossref", { k: 1.5 }, "Title", [], true, 5),
    call("candidate", "crossref", "x", "Title", "AB", 2020),
    call("candidate", "crossref", "x", "Title", ["A", 1], 2020),
    call("candidate", "crossref", "x", "😀".repeat(4000), [], "20201231"),
    call("candidate", "crossref", "x", "😀".repeat(4001), [], "2020"),
    call("candidate", "crossref", "x", "Title", [], "２０２０年", "y".repeat(40010)),
  ]);
});

// ---------------------------------------------------------------------------------------------
// The transport.

type Reply = { status?: number; headers?: Obj; body?: string; json?: unknown; body_hex?: string; chunks?: (string | { hex: string })[]; error?: string; after?: number };
const PHRASES: Record<number, string> = { 200: "OK", 201: "Created", 302: "Found", 307: "Temporary Redirect", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 429: "Too Many Requests", 500: "Internal Server Error", 503: "Service Unavailable" };
const calls: Obj[] = [];
let timers: { fire: () => void }[] = [];
const fireTimers = () => { const pending = timers; timers = []; for (const t of pending) t.fire(); };
/** A clock as the oracle's: now() answers t and adds tick; sleep(x) is recorded and adds x; timers wait to be fired. */
function fakeClock(start: number, tick: number) {
  let t = start;
  const sleeps: number[] = [];
  const clock: s.Clock = {
    now: () => { const v = t; t += tick; return v; },
    sleep: async x => { sleeps.push(x); t += x; },
    timer: (_seconds, fire) => { const entry = { fire }; timers.push(entry); return () => { timers = timers.filter(e => e !== entry); }; },
  };
  return { clock, sleeps };
}
const bytesOf = (reply: Reply): Uint8Array[] => reply.chunks ? reply.chunks.map(c => typeof c === "string" ? new TextEncoder().encode(c) : Buffer.from(c.hex, "hex"))
  : reply.body_hex !== undefined ? [Buffer.from(reply.body_hex, "hex")] : [new TextEncoder().encode(reply.body ?? dumps(reply.json ?? null))];
const aborted = (signal: AbortSignal) => new DOMException("This operation was aborted", "AbortError");
/** fetch as the oracle's httpx.stream stub answers; it records every request. */
const stubFetch = (answers: Record<string, Reply>): s.Fetch => (async (url: string | URL | Request, init: RequestInit = {}) => {
  calls.push({ method: init.method, url: String(url), headers: init.headers });
  assert.equal(init.redirect, "manual");
  const signal = init.signal!;
  const reply = answers[String(url)];
  if (!reply) throw new Error(`no answer for ${url}`);
  if (reply.error && reply.after === undefined) {
    if (reply.error === "ReadTimeout") return new Promise((_, reject) => { signal.addEventListener("abort", () => reject(aborted(signal))); fireTimers(); });
    throw Object.assign(new TypeError("fetch failed"), { cause: { code: reply.error === "ConnectTimeout" ? "UND_ERR_CONNECT_TIMEOUT" : "ECONNREFUSED" } });
  }
  const chunks = bytesOf(reply);
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (reply.error && i === reply.after) {
        if (reply.error === "ReadTimeout") return new Promise<void>(resolve => { signal.addEventListener("abort", () => { controller.error(aborted(signal)); resolve(); }); fireTimers(); });
        controller.error(new TypeError("terminated"));
        return;
      }
      if (i < chunks.length) controller.enqueue(chunks[i++]); else controller.close();
    },
  }, { highWaterMark: 0 });
  const status = reply.status ?? 200;
  return new Response(body, { status, statusText: PHRASES[status], headers: reply.headers ?? {} });
}) as s.Fetch;
// No test reaches the network: a fetch without a stub fails.
const refuse = (async () => { throw new Error("network use in a test"); }) as unknown as s.Fetch;
s.setScholarlyFetch(refuse);
after(() => { s.setScholarlyFetch(null); s.setScholarlyClock(null); s.setScholarlyEnv(null); });

type Exchange = { label: string; req: Obj; answers: Record<string, Reply>; env?: Record<string, string>; clock?: { start?: number; tick?: number; last?: Record<string, number> } };
async function exchanges(cases: Exchange[]): Promise<void> {
  const got: Obj[] = [];
  for (const c of cases) {
    calls.length = 0;
    timers = [];
    const { clock, sleeps } = fakeClock(c.clock?.start ?? 1000, c.clock?.tick ?? 0);
    s.setScholarlyClock(clock, c.clock?.last ?? {});
    s.setScholarlyEnv(c.env ?? {});
    s.setScholarlyFetch(stubFetch(c.answers));
    const result = await mine(() => s.execute(c.req));
    s.setScholarlyFetch(refuse);
    got.push({ result, calls: text(calls), sleeps, last: s.scholarlyLast(), timers: timers.length });
  }
  const want = oracleRaw(cases.map(c => ({ op: "core", module: "scholarly", function: "execute", args: [c.req], httpx: c.answers, record: true,
    env: c.env ?? {}, clock: { start: 1000, tick: 0, ...c.clock } })));
  cases.forEach((c, i) => {
    assert.deepEqual(got[i].result, theirs(want[i]), c.label);
    assert.equal(got[i].calls, text(want[i].calls), `${c.label}: requests`);
    assert.deepEqual(got[i].sleeps, want[i].sleeps, `${c.label}: sleeps`);
    assert.deepEqual(got[i].last, want[i].last, `${c.label}: last request times`);
    assert.equal(got[i].timers, 0, `${c.label}: no timer left`);
  });
}

const CROSSREF = "https://api.crossref.org/works/10.5555%2Fpublic-control";
const crossref = { provider: "crossref", url: CROSSREF };

test("execute: one GET, httpx's outcomes for each status, redirects not followed, headers and params", async () => {
  await exchanges([
    ...[200, 201, 302, 307, 401, 403, 404, 429, 500, 503].map(status => ({ label: `status ${status}`, req: crossref,
      answers: { [CROSSREF]: { status, body: status === 200 ? J({ message: work() }) : "failure", headers: status === 302 ? { location: "https://elsewhere.invalid/" } : { "content-type": "application/json" } } } })),
    { label: "no content type", req: crossref, answers: { [CROSSREF]: { body: "x" } } },
    { label: "two content types", req: crossref, answers: { [CROSSREF]: { body: "x", headers: { "Content-Type": "text/xml; charset=UTF-8" } } } },
    { label: "invalid UTF-8 and a BOM kept", req: crossref, answers: { [CROSSREF]: { body_hex: "efbbbf7b7d eda080 ff c328 e282".replace(/ /g, "") } } },
    { label: "chunks split inside a character", req: crossref, answers: { [CROSSREF]: { chunks: [{ hex: "ed959c" + "ea" }, { hex: "b5ad" }, "어 😀", ""] } } },
    { label: "empty body", req: crossref, answers: { [CROSSREF]: { status: 200, body: "" } } },
    { label: "unpaywall without an email", req: { provider: "unpaywall", url: "https://api.unpaywall.org/v2/10.5555%2Ftest" }, answers: {} },
    { label: "unpaywall with an email", req: { provider: "unpaywall", url: "https://api.unpaywall.org/v2/10.5555%2Ftest" }, env: { UNPAYWALL_EMAIL: "a+b c@x.org" },
      answers: { "https://api.unpaywall.org/v2/10.5555%2Ftest?email=a%2Bb+c%40x.org": { json: { doi: "10.5555/test", is_oa: false, oa_locations: [] } } } },
    { label: "openalex with a key", req: { provider: "openalex", url: "https://api.openalex.org/works/https://doi.org/10.1234%2Fx" }, env: { OPENALEX_API_KEY: "k-1", UNPAYWALL_EMAIL: "x@y.z" },
      answers: { "https://api.openalex.org/works/https://doi.org/10.1234%2Fx": { json: openalexWork() } } },
    { label: "openalex without a key", req: { provider: "openalex", url: "https://api.openalex.org/works?search=x&per_page=5" }, answers: { "https://api.openalex.org/works?search=x&per_page=5": { json: {} } } },
    { label: "an unsupported scheme", req: { provider: "crossref", url: "ftp://api.crossref.org/works" }, answers: {} },
    { label: "no scheme", req: { provider: "crossref", url: "api.crossref.org/works" }, answers: {} },
    { label: "no url", req: { provider: "crossref" }, answers: {} },
    { label: "no provider", req: { url: CROSSREF }, answers: {} },
  ]);
});

test("execute: the byte limit mid-stream, timeouts and connection failures are transport errors", async () => {
  const mb = "x".repeat(1_000_000);
  await exchanges([
    { label: "exactly the limit", req: crossref, answers: { [CROSSREF]: { chunks: [mb, mb] } } },
    { label: "one byte over, mid-stream", req: crossref, answers: { [CROSSREF]: { chunks: [mb, mb.slice(1), "yz", "never read"] } } },
    { label: "over in one chunk", req: crossref, answers: { [CROSSREF]: { status: 404, chunks: [mb + mb + "!"] } } },
    { label: "a read timeout before the reply", req: crossref, answers: { [CROSSREF]: { error: "ReadTimeout" } } },
    { label: "a read timeout after two chunks", req: crossref, answers: { [CROSSREF]: { chunks: ["ab", "cd", "ef"], error: "ReadTimeout", after: 2 } } },
    { label: "a read timeout before any chunk", req: crossref, answers: { [CROSSREF]: { chunks: ["ab"], error: "ReadTimeout", after: 0 } } },
    { label: "a connect timeout", req: crossref, answers: { [CROSSREF]: { error: "ConnectTimeout" } } },
    { label: "a refused connection", req: crossref, answers: { [CROSSREF]: { error: "ConnectError" } } },
    { label: "a broken body", req: crossref, answers: { [CROSSREF]: { chunks: ["partial ", "body"], error: "ReadError", after: 1 } } },
  ]);
});

test("execute: the rate interval per provider group, from the last request", async () => {
  const pubmed = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=x&retmode=json&retmax=5";
  const arxiv = "https://export.arxiv.org/api/query?id_list=1706.03762";
  const answers = { [pubmed]: { body: "{}" }, [arxiv]: { body: "<feed/>" }, [CROSSREF]: { body: "{}" } };
  await exchanges([
    { label: "first request, no wait", req: crossref, answers },
    { label: "arXiv one second after the last", req: { provider: "arxiv", url: arxiv }, answers, clock: { start: 1000, last: { arxiv: 999 } } },
    { label: "arXiv long after", req: { provider: "arxiv", url: arxiv }, answers, clock: { start: 1000, last: { arxiv: 990 } } },
    { label: "PubMed shares NCBI's slot", req: { provider: "pubmed", url: pubmed }, answers, clock: { start: 1000.25, tick: 0.125, last: { ncbi: 1000, arxiv: 999 } } },
    { label: "PMC too, other groups apart", req: { provider: "pmc", url: pubmed }, answers, clock: { start: 1000, tick: 0.5, last: { pmc: 1000, crossref: 1000 } } },
    { label: "configuration_required still waits", req: { provider: "unpaywall", url: "https://api.unpaywall.org/v2/x" }, answers, clock: { start: 5, last: { unpaywall: 4.75 } } },
  ]);
  // Calls run one at a time, each spaced from the one before.
  calls.length = 0;
  const { clock, sleeps } = fakeClock(1000, 0);
  s.setScholarlyClock(clock);
  s.setScholarlyEnv({});
  s.setScholarlyFetch(stubFetch(answers));
  const results = await Promise.all([s.execute({ provider: "arxiv", url: arxiv }), s.execute({ provider: "arxiv", url: arxiv }), s.execute(crossref)]);
  s.setScholarlyFetch(refuse);
  assert.deepEqual(results.map(r => r.outcome), ["complete", "complete", "complete"]);
  assert.deepEqual(sleeps, [0, 3.1, 0]);
  assert.deepEqual(s.scholarlyLast(), { arxiv: 1003.1, crossref: 1003.1 });
});

test("the error classes callers catch: the integrity audit's and reference_agent's except clauses", () => {
  const kinds = ["ValueError", "JSONDecodeError", "KeyError", "TypeError", "AttributeError", "UnicodeEncodeError", "EntitiesForbidden", "ParseError", "IndexError", "StopIteration", "OverflowError"];
  assert.deepEqual(kinds.map(k => s.auditError(new s.PyError(k, ""))), [true, true, true, true, true, true, true, false, false, false, false]);
  assert.deepEqual(kinds.map(k => s.contractError(new s.PyError(k, ""))), [true, true, true, true, true, true, true, true, false, false, false]);
  assert.ok(s.auditError(new ReviewError("x")) && s.contractError(new CorrectableToolInput("x")) && !s.contractError(new Error("x")));
});

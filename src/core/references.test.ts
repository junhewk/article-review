/** Stage 6 against the Python core: references.py's bibliography check, here and in crp_core. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { oracleRaw } from "./oracle.ts";
import { CorrectableToolInput, ReviewError } from "./errors.ts";
import { dumps } from "./compat/json.ts";
import { parseDocument } from "./parsers.ts";
import * as refs from "./references.ts";
import { abstractOf, referenceStart } from "./reference-review.ts";
import { HTML5 } from "./html-entities.ts";
import { fresh } from "./python-values.ts";

type Obj = Record<string, any>;
type Got = { json?: string; error?: string; type?: string; details?: string };
const text = (v: unknown) => dumps(v, { ensureAscii: false });

function mine(run: () => unknown): Got {
  try {
    return { json: text(run()) };
  } catch (e) {
    if (e instanceof CorrectableToolInput) return { error: e.message, type: "CorrectableToolInput", details: text(e.details) };
    if (e instanceof ReviewError) return { error: e.message, type: "ReviewError" };
    return { type: "other" };
  }
}
const theirs = (r: any): Got => "json" in r ? { json: r.json }
  : r.type === "CorrectableToolInput" ? { error: r.error, type: r.type, details: text(r.details) }
    : r.type === "ReviewError" ? { error: r.error, type: r.type } : { type: "other" };

type Case = { label: string; module: string; fn: string; kwargs: Obj; run: () => unknown };
/** Every case in one oracle call; each compares as Python's JSON bytes, or as its error. */
function compare(cases: Case[]): void {
  const got = cases.map(c => mine(() => c.run()));
  const want = oracleRaw(cases.map(c => ({ op: "core", module: c.module, function: c.fn, args: [], kwargs: c.kwargs }))).map(theirs);
  cases.forEach((c, i) => assert.deepEqual(got[i], want[i], c.label));
}

const seg = (n: number, value: string, kind = "paragraph", locator = `p:${n}`) => ({ segment_id: `s${n}`, locator, kind, text: value });
const paras = (...values: string[]) => values.map((v, i) => seg(i + 1, v));
const note = (n: number, label: string, value: string, kind = "footnote") => seg(n, value, kind, `${kind}:${label}`);
const LINES = Array.from({ length: 30 }, (_, i) => i + 1).join(" ");

/** Bibliographies of every style the check reads, and the ways extraction breaks them. */
const BIBLIOGRAPHIES: [string, Obj[]][] = [
  ["author-year", paras("Introduction", "A claim is attributed to Smith (2020) and (Missing, 2021).", "References",
    "Smith, A. (2020). Example source. https://doi.org/10.1000/example", "Unused, B. (2018). Unused source. https://doi.org/10.1000/unused")],
  ["numbered ranges and a shared DOI", paras("Text", "Prior work [1-2] and an absent source [4].", "References",
    "[1] First. doi:10.1000/same", "[2] Second. doi:10.1000/same", "[3] Unused.")],
  ["numbered with a gap, duplicates and wide ranges", paras("Body [1], [2–3], [5; 7], [9—12] and [0], [600], [1-200].", "Bibliography",
    "1. Alpha study. 2001.", "2. Beta study. 2002.", "3) Gamma study.", "5. Delta.", "5. Delta again.", "7. Epsilon. doi:10.1234/abc.", "9. Zeta 10.1234/ab cd", "12. Eta.")],
  ["numbered inline after the heading", paras("Methods follow [1].", "Literature cited: [1] Kim J. Inline. 2019. [2] Lee K. Next. 2020.")],
  ["text before the heading in one block", paras("Claim [2].", "Our sources. References [1] Park S. One. [2] Choi H. Two. doi:10.5555/ X-1")],
  ["Korean heading", paras("서론", "선행 연구는 이를 지지한다 [1,2].", "참고 문헌 :", "[1] 김철수. 연구 하나. 학회지. 2020;3:1-4.", "[2] 이영희. 연구 둘. 학회지. 2021;4:5-9. doi:10.1234/K-2")],
  ["Korean heading spelled together", paras("본문 (Han, 2019) 인용.", "참고문헌", "Han, J. (2019). 한국어 제목. 학술지.", "Han, J. (2019). 한국어 제목. 학술지.")],
  ["dense line numbers", paras(`${LINES} Claim (Smith, 2020; Jones, 2021).`, `${LINES} References ${LINES} Smith, A. (2020). First source. Jones, B. (2021). Second source.`)],
  ["extraction breaks", paras(`${LINES} Prior work (Ha lvorsen, 1999; Northern Health Council, 2019; Northern Health Council, 2025; Okonkwo, 1998; Núñez-Ålund, 2020).`,
    `References ${LINES} Halvorsen, C. (1999). Fictional study of ward routines. Northern Health Council. (2019). Fictional position statement. `
    + "Northern Health Council. (2025). Updated fictional position statement. Okonkwo, M. (1998). Fictional household survey. https://doi.org/10.5555/ XMPL199809205 "
    + "Núñez-Ålund, C. (2020). Fictional consent interviews. https://doi.org/10.5555/ x1291- 020 -00495- 1")],
  ["corporate authors", paras("As the World Health Organization (2018) and (American Psychological Association, 2020) note; also Ministry of Health (2019a).",
    "References", "World Health Organization. (2018). Guidance. ", "American Psychological Association (2020). Manual.",
    "Ministry of Health. (2019a). Report one.", "Ministry of Health. (2019b). Report two.")],
  ["narrative et al. and grouped citations", paras("Lee et al. (2015) and Lee (2015) agree (Kim, 2001a, 2001b; Park & Choi, 2010).", "References",
    "Lee, D. K. (2015). One. Kim, A. (2001a). Two. Kim, A. (2001b). Three. Park, S., & Choi, H. (2010). Four.")],
  ["broken DOIs", paras("Cited (Doe, 2000) and (Roe, 2001).", "References",
    "Doe, J. (2000). Title. https://doi.org/10.12/short and 10.1234/ok-one. 10.1234/ok-one",
    "Roe, R. (2001). Other. doi: 10.98765 / spaced-out- part -2 and 10.abc/x; 10.1234/é")],
  ["heading but nothing after", paras("A body (Kim, 2000).", "References")],
  ["no heading", paras("Only a body (Kim, 2000) and [1].", "Kim, A. (2000). Not a bibliography.")],
  ["unparsed paragraphs", paras("Body text.", "참고문헌", "김철수 (2020) 연구 제목, 학술지", "이영희, 연구 둘, 2021")],
  ["empty", []],
  ["astral, combining and Hangul text", paras("😀 Claim [1] é and [2].", "References", "[1] 😀 Émile, A. Astral 𝒜 title. doi:10.1234/𝒜", "[2] 한글 제목 하ᅡ. 10.1234/x-😀")],
  ["Arabic-Indic numbers", paras("Body [١] and [2].", "References", "[١] First Arabic-Indic.", "[2] Second.")],
  ["single numbered entry", paras("Body [1].", "References", "[1] Only one. 2020.")],
  ["numbers that do not start low", paras("Body.", "References", "17. One 2001.", "18. Two 2002.", "19. Three 2003.")],
  ["long first reference block", paras("Body (Long, 2020).", "References", "Long, A. (2020). " + "가".repeat(230) + "😀".repeat(20))],
  ["duplicate normalized entries", paras("Body [1] [2].", "References", "[1] Same Entry, 2020.", "[2] same   entry 2020")],
  ["notes alongside a bibliography", [seg(1, "Body"), seg(2, "A claim is made by Smith (2020).[^1]"), seg(3, "References"),
    seg(4, "Smith, A. (2020). Example source. https://doi.org/10.1000/example"), note(5, "1", "Compare Jones, B. (2019). A note-only source.")]],
];

/** Notes-only manuscripts: full notes, Ibid., short forms, op. cit., several works in one note. */
const NOTES: [string, Obj[]][] = [
  ["the pytest case", [seg(1, "Body"), seg(2, "First claim.[^1] Second.[^2] Third.[^3] Fourth.[^4] Fifth.[^5] Sixth.[^6] Seventh.[^7] Missing.[^9]"),
    note(3, "1", "Ana Kim, Synthetic Ethics (Seoul: Press, 2001), 4."), note(4, "2", "Ibid., 7."),
    note(5, "3", "See Bo Lee, \"A Synthetic Essay,\" Journal 3 (2010): 1-9; Ana Kim, Later Book (Busan: Press, 2012), 2."),
    note(6, "4", "Lee, \"Synthetic Essay,\" 5."), note(7, "5", "Kim, 9."), note(8, "6", "Kim, Later Book, 3."),
    note(9, "7", "The argument is developed further below."), note(10, "8", "Never cited.")]],
  ["Korean forms", [seg(1, "본문[^1] 둘[^2] 셋[^3] 넷[^4] 다섯[^5] 여섯[^e1]"),
    note(2, "1", "홍길동, 『가상의 책』 (서울: 출판사, 2005), 12."), note(3, "2", "위의 책, 15."),
    note(4, "3", "Kim Ana, Synthetic Ethics (2001), 4; Kim Ana, Later Book (2012), 9."), note(5, "4", "Kim, 앞의 책, 3."),
    note(6, "5", "같은 글, 7."), note(7, "e1", "cf. Bo Lee, Essay (2010).", "endnote")]],
  ["op. cit. and short titles", [seg(1, "A.[^a] B.[^b] C.[^c] D.[^d] E.[^e] F.[^f]"),
    note(2, "a", "Ana Kim, First Title (Seoul, 2001), 1."), note(3, "b", "Ana Kim, Second Title (Seoul, 2002), 1."),
    note(4, "c", "Kim, op. cit., 5."), note(5, "d", "Kim, Second Title, 6."), note(6, "e", "Kim, Unknown Title, 7."), note(7, "f", "Id. at 9.")]],
  ["order, duplicates and unmatched markers", [seg(1, "Late[^3] early[^1] again[^3] none[^x]"), note(2, "1", "Park, S. Book (1999)."),
    note(3, "3", "Ibid."), note(4, "3", "Repeated label (2003)."), note(5, "2", "Uncited note (2004).")]],
  ["Ibid. after a multi-work note", [seg(1, "One.[^1] Two.[^2] Three.[^3]"), note(2, "1", "A. Kim, X (2001); B. Lee, Y (2002)."), note(3, "2", "Ibid., 3."),
    note(4, "3", "Compare Lee, 4.")]],
  ["a note list with a part without a year", [seg(1, "One.[^1]"), note(2, "1", "A. Kim, X (2001); see the discussion above.")]],
  ["dense line numbers with notes", [seg(1, `${LINES} Body[^1] with numbers.`), note(2, "1", "Ann Roe, Title (2010).")]],
  ["endnotes only", [seg(1, "Body[^e1] and[^e2]."), note(2, "e1", "Endnote work (2018).", "endnote"), note(3, "e2", "Ibid.", "endnote")]],
  ["a note whose locator has no label", [seg(1, "Body[^1]."), seg(2, "Odd note (2001).", "footnote", "footnote")]],
  ["notes with a lone surname and initials", [seg(1, "A[^1] B[^2] C[^3] D[^4]"), note(2, "1", "Kim, A. (2001). Title one."), note(3, "2", "Kim"),
    note(4, "3", ", 2002 without author"), note(5, "4", "O’Brien-Smith, Q., Essay (1999); ibid.; Kim, 4")]],
];

/** Generated bibliographies: pieces of every style joined at random (a fixed seed), so regex edges meet each other. */
function generated(count: number): [string, Obj[]][] {
  let seed = 7;
  const rand = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const pick = <T>(xs: T[]) => xs[rand(xs.length)];
  const names = ["Smith", "Núñez-Ålund", "O’Neil", "Lee", "Park", "World Health Organization", "Korean Medical Association", "Ha lvorsen", "Kim"];
  const years = ["2020", "2019a", "1999", "2021b", "2101", "١٩٩٩"];
  const refPieces = [
    () => `${pick(names)}, ${pick(["A.", "A. B.", "J.-P."])} (${pick(years)}). ${pick(["Title", "제목", "😀 title"])}. ${pick(["", "https://doi.org/10.1234/ab-c", "doi:10.5555/ X1- 2", "10.12/bad", "10.1234/ok."])}`,
    () => `${pick(names)}. (${pick(years)}). Statement.`,
    () => `[${rand(6) + 1}] ${pick(names)} ${pick(years)}. ${pick(["doi:10.1000/same", "Text", ""])}`,
    () => `${rand(6) + 1}. ${pick(names)} ${pick(["Report", "Article"])} ${pick(years)}.`,
    () => `${rand(9) + 1}) item`,
    () => pick(["x ".repeat(rand(500)), "\n", "  ", "참고문헌 아님"]),
  ];
  const bodyPieces = [
    () => `${pick(names)} (${pick(years)})`, () => `(${pick(names)}, ${pick(years)}; ${pick(names)} et al., ${pick(years)})`,
    () => `[${rand(5) + 1}${pick(["", "-3", ",4", "–6", "; 2"])}]`, () => `${pick(names)} et al. (${pick(years)})`, () => pick(["text", "본문", "😀", "1 2 3"]),
  ];
  const out: [string, Obj[]][] = [];
  for (let i = 0; i < count; i++) {
    const body = Array.from({ length: 1 + rand(4) }, () => Array.from({ length: 1 + rand(5) }, () => pick(bodyPieces)()).join(" "));
    const heading = pick(["References", "참고문헌", "Bibliography:", "literature cited", "Notes"]);
    const refsText = Array.from({ length: rand(6) }, () => pick(refPieces)());
    const inline = rand(3) === 0;
    const values = inline ? [...body, `${heading} ${refsText.join(" ")}`] : [...body, heading, ...refsText.filter(Boolean)];
    out.push([`generated ${i}`, paras(...values.filter(v => v.length))]);
  }
  return out;
}

test("the bibliography check (_local_report) and reference_start match Python on many bibliographies", () => {
  const cases: Case[] = [];
  for (const [label, segments] of [...BIBLIOGRAPHIES, ...NOTES, ...generated(120)]) {
    cases.push({ label: `report: ${label}`, module: "references", fn: "_local_report", kwargs: { segments }, run: () => refs.localReport(fresh(segments)) });
    const document = { sha256: "synthetic-references", segments };
    cases.push({ label: `start: ${label}`, module: "reference_review", fn: "reference_start", kwargs: { document }, run: () => referenceStart(fresh(document)) });
    cases.push({ label: `partition: ${label}`, module: "references", fn: "_partition_segments", kwargs: { segments }, run: () => refs.partitionSegments(fresh(segments)) });
  }
  compare(cases);
});

test("the pytest manuscripts, parsed as Markdown, give Python's report", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crp-references-"));
  try {
    const files: [string, string][] = [
      ["paper.md", "# Introduction\n\nA claim is attributed to Smith (2020) and (Missing, 2021).\n\n# References\n\nSmith, A. (2020). Example source. https://doi.org/10.1000/example\n\nUnused, B. (2018). Unused source. https://doi.org/10.1000/unused\n"],
      ["numbered.md", "# Text\n\nPrior work [1-2] and an absent source [4].\n\n# References\n\n[1] First. doi:10.1000/same\n\n[2] Second. doi:10.1000/same\n\n[3] Unused.\n"],
      ["notes.md", "# Body\n\nFirst claim.[^1] Second.[^2] Third.[^3] Fourth.[^4] Fifth.[^5] Sixth.[^6] Seventh.[^7] Missing.[^9]\n\n"
        + "[^1]: Ana Kim, Synthetic Ethics (Seoul: Press, 2001), 4.\n\n[^2]: Ibid., 7.\n\n"
        + "[^3]: See Bo Lee, \"A Synthetic Essay,\" Journal 3 (2010): 1-9; Ana Kim, Later Book (Busan: Press, 2012), 2.\n\n"
        + "[^4]: Lee, \"Synthetic Essay,\" 5.\n\n[^5]: Kim, 9.\n\n[^6]: Kim, Later Book, 3.\n\n[^7]: The argument is developed further below.\n\n[^8]: Never cited.\n"],
      ["both.md", "# Body\n\nA claim is made by Smith (2020).[^1]\n\n# References\n\nSmith, A. (2020). Example source. https://doi.org/10.1000/example\n\n[^1]: Compare Jones, B. (2019). A note-only source.\n"],
    ];
    const cases: Case[] = [];
    for (const [name, body] of files) {
      fs.writeFileSync(path.join(dir, name), body);
      const segments = (await parseDocument(path.join(dir, name))).segments;
      cases.push({ label: name, module: "references", fn: "_local_report", kwargs: { segments }, run: () => refs.localReport(fresh(segments)) });
    }
    compare(cases);
    // What the pytest cases assert, here too.
    const notes = refs.localReport((await parseDocument(path.join(dir, "notes.md"))).segments);
    assert.equal(notes.citation_style, "notes");
    assert.deepEqual(notes.entries.map((e: Obj) => e.noteMarkers), [["[^1]", "[^2]"], ["[^3]", "[^4]"], ["[^3]", "[^6]"], ["[^5]"], ["[^7]"], ["[^8]"]]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the helpers later modules import match Python", () => {
  const cases: Case[] = [];
  const add = (fn: string, kwargs: Obj, run: () => unknown) => cases.push({ label: `${fn} ${dumps(kwargs).slice(0, 80)}`, module: "references", fn, kwargs, run });
  for (const value of ["Ünïcode — TEXT, with   spaces!", "  ", "😀 a_b ß ΣΑΣ", "하ᅡ 결합", "x y"]) add("_normalized", { value }, () => refs.normalized(value));
  add("_normalized", { value: 3 }, () => refs.normalized(3));
  for (const value of [LINES + " text 10.5 a1 ./3", "1 2 3", "1/2 3. 99 100 " + LINES]) add("_without_dense_line_numbers", { value }, () => refs.withoutDenseLineNumbers(value));
  for (const value of ["doi: 10.1234 / abc- def -12", "10.1234/ x 10.5555/abc- Def", "https://doi.org/10.98765/ " + "a".repeat(210) + "- b", "no doi"]) {
    add("_repair_doi_spacing", { value }, () => refs.repairDoiSpacing(value));
  }
  const entries = [{ author: "Halvorsen" }, { author: "Northern Health Council" }, { author: " Núñez-Ålund " }, { author: "" }, {}];
  for (const value of ["Ha lvorsen and Northern  Health Coun cil, NÚÑEZ-ÅLUND, Halvorsen", "Hal vor sen? no"]) {
    add("_repair_split_authors", { value, entries }, () => refs.repairSplitAuthors(value, fresh(entries)));
  }
  const pieces = [{ locator: "p:1", text: "[1] One. 2001." }, { locator: "p:2", text: "[2] Two 10.1234/ x." }];
  add("_reference_entries", { reference_segments: pieces }, () => refs.referenceEntries(fresh(pieces)));
  add("_reference_entries", { reference_segments: [] }, () => refs.referenceEntries([]));
  const notes = NOTES[0][1];
  add("_note_entries", { segments: notes }, () => refs.noteEntries(fresh(notes)));
  add("_note_label", { segment: { locator: "footnote:a:b" } }, () => refs.noteLabel({ locator: "footnote:a:b" }));
  add("_issue", { kind: "k", message: "m", extra: 1 }, () => refs.issue("k", "m", { extra: 1 }));
  const entry = (over: Obj) => ({ reference_id: "ref-0001", text: "Kim, A. (2020). 제목 & title/with ? marks + more ~_.-", dois: ["10.1234/a b(c)"], ...over });
  for (const provider of ["crossref", "openalex", "other"]) {
    for (const over of [{}, { dois: [] }, { dois: null }, { text: "x".repeat(600) + "😀" }, { dois: [], text: "😀".repeat(600) }, { dois: "10.9/x" }, { dois: [], text: ["a"] }]) {
      add("_metadata_url", { provider, entry: entry(over) }, () => refs.metadataUrl(provider, entry(over)));
    }
  }
  const crossref = [{ message: { DOI: "10.1/x", title: ["T"], published: { "date-parts": [[2020]] }, "container-title": ["J"] } },
    { message: { items: [{ DOI: "10.1/a", title: [] }, "skip", { title: "String title" }, { DOI: "late" }] } }, { message: null }, {},
    { message: { items: null } }, { message: { items: "abc" } }, { message: { items: { a: 1 } } }, { message: [1] }, { message: { DOI: "", items: [{ title: [5] }] } }];
  for (const payload of crossref) add("_metadata_items", { provider: "crossref", payload }, () => refs.metadataItems("crossref", fresh(payload)));
  const openalex = [{ results: [{ doi: "https://doi.org/10.1/x", display_name: "T", publication_date: "2020-01-02", primary_location: { source: { display_name: "J" } } },
    { primary_location: null }, { primary_location: { source: null } }, 7, {}, {}] }, { results: null }, {}, { results: [{ primary_location: 5 }] }];
  for (const payload of openalex) add("_metadata_items", { provider: "openalex", payload }, () => refs.metadataItems("openalex", fresh(payload)));
  compare(cases);
});

test("Crossref abstracts read as Python's HTMLParser reads them, and OpenAlex's inverted index", () => {
  const html = [
    "<jats:p>Signs helped navigation in one setting.</jats:p>",
    "<jats:title>Abstract</jats:title><jats:p>Text &amp; more &lt;b&gt; &#x2013; &#8212; &copy &notanentity; &ampx &#0; &#xD800; &#1114112; &#128; &#99999999999999999999;</jats:p>",
    "<p class=\"a\" data-x='1' bare=2 flag>One <i>two</i> <br/> three <img src=x /></p>",
    "<script>var a = '<p>&amp;</p>';</script>After &amp; script <style>p { x: 1 }</style>end",
    "<title>A &amp; B</title><textarea>x &lt; y</textarea> tail",
    "<!-- comment --> visible <!--x--!> <?pi stuff?> <!DOCTYPE html> <![CDATA[ hidden ]]> <![if x]> <!bogus> </3> </> </ p>",
    "Unterminated <p tag", "Tail with amp &amp", "Tail with amp &amp;", "Tail &amp then space ", "a < b and c <", "Ends with <",
    "<p>x</p><SCRIPT>no end", "<plaintext><b>raw &amp;</b>", "<a href=\"x>y\">link</a> <b\nclass=c>bold</b>", "<p/ >odd</p><p =x>eq</p>",
    "   ", "", "😀".repeat(10) + "&amp" + "😀".repeat(30), "x".repeat(40001), "<p>" + "가 ".repeat(20000) + "</p>",
    "Line\nbreaks\tand　ideographic spaces", "<xmp><b>kept</b></xmp> <iframe>&amp;</iframe> <noembed>n</noembed> <noframes>f</noframes> after",
  ];
  const cases: Case[] = html.map(abstract => ({ label: `crossref ${abstract.slice(0, 40)}`, module: "reference_review", fn: "_abstract",
    kwargs: { provider: "crossref", raw: { abstract } }, run: () => abstractOf("crossref", { abstract }) }));
  // Every named reference, with and without its semicolon, followed by text.
  const names = Object.keys(HTML5);
  for (let i = 0; i < names.length; i += 400) {
    const abstract = names.slice(i, i + 400).map(n => `&${n}x`).join(" ");
    cases.push({ label: `entities ${i}`, module: "reference_review", fn: "_abstract", kwargs: { provider: "crossref", raw: { abstract } }, run: () => abstractOf("crossref", { abstract }) });
  }
  const indexes = [{ Signs: [0], helped: [1], "navigation.": [2] }, { a: [1] }, { a: [-1] }, { a: [0], b: [0] }, { a: [10001] }, {}, { a: [0, 2], b: [1] },
    { a: "0" }, { a: [true] }, { a: [0.5] }, { b: [1], a: [0] }, Object.fromEntries(Array.from({ length: 10001 }, (_, i) => [`w${i}`, [i]]))];
  for (const index of indexes) {
    cases.push({ label: `openalex ${dumps(index).slice(0, 40)}`, module: "reference_review", fn: "_abstract", kwargs: { provider: "openalex", raw: { abstract_inverted_index: index } },
      run: () => abstractOf("openalex", { abstract_inverted_index: fresh(index) }) });
  }
  for (const raw of [{}, { abstract: 5 }, { abstract_inverted_index: [1] }]) {
    for (const provider of ["crossref", "openalex"]) cases.push({ label: `${provider} ${dumps(raw)}`, module: "reference_review", fn: "_abstract", kwargs: { provider, raw }, run: () => abstractOf(provider, raw) });
  }
  compare(cases);
});

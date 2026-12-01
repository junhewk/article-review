/**
 * core/src/crp_core/references.py: the local bibliography check a reference review starts from —
 * the bibliography's entries (numbered, author–year, corporate authors, or the works named in
 * notes), their in-text citations, DOIs, and repairs of extraction artifacts; and the metadata
 * lookups' URLs and candidate records. Every pattern is Python's (compat/regex.ts).
 */
import { I, S, compile, escape, type Match } from "./compat/regex.ts";
import { casefold, cpCompare, cpLength, cpSlice, inRanges, isdigit, rstrip, splitWhitespace, strip } from "./compat/text.ts";
import { DECIMAL } from "./compat/unicode.ts";
import { pyRepr } from "./language.ts";
import { dget, get, isDict, need, substring, truthy, wellFormed } from "./python-values.ts";
import { detectStructure, type Structure } from "./document-structure.ts";

type Obj = Record<string, any>;

export const REFERENCE_HEADING = compile("\\b(?:references|bibliography|literature cited)\\b", I);
// A standalone heading outranks incidental mentions in prose. Keep the legacy coalesced
// extraction fallback below when no such boundary exists; that fallback is still provisional.
const STANDALONE_REFERENCE_HEADING = compile("^(?:\\d+(?:\\.\\d+)*[.)]?\\s+)?(?:references|bibliography|literature cited|참고\\s*문헌)\\s*[:：.]?$", I);
export const DOI = compile("10\\.\\d{4,9}/[-._;()/:A-Z0-9]+", I);
export const YEAR = compile("(?:19|20)\\d{2}[a-z]?");
export const SURNAME = "[A-Z][A-Za-zÀ-ÖØ-öø-ÿ'’\\-]+";
export const NARRATIVE_CITATION = compile(`\\b(${SURNAME})(?:\\s+et\\s+al\\.)?\\s*\\((${YEAR.pattern})\\)`);
export const AUTHOR_YEAR_REFERENCE = compile(`(${SURNAME}),\\s+(?:[A-Z]\\.\\s*)+.{0,500}?\\((${YEAR.pattern})\\)\\.`, S);
export const CORPORATE_AUTHOR_YEAR_REFERENCE = compile(
  "(?<![\\w,])"
  + "((?:[A-Z][A-Za-zÀ-ÖØ-öø-ÿ&'’\\-]*\\s+){1,7}"
  + "(?:Society|Association|Organization|Organisation|Committee|Agency|Institute|"
  + `Ministry|Department|Council|Office|Group))\\.?\\s*\\((${YEAR.pattern})\\)\\.`,
);
export const NUMBERED_REFERENCE = compile("(?:^|\\s)(?:\\[(\\d{1,4})\\]|(\\d{1,4})[.)])\\s+");
export const NUMBERED_CITATION = compile("\\[([0-9,;\\-–—\\s]+)\\]");
export const NOTE_KINDS = ["footnote", "endnote"];
export const NOTE_MARKER = compile("\\[\\^([^\\]\\s]+)\\]");
// "Ibid." and its Korean forms name the work of the note before.
export const NOTE_IBID = compile("^(?:ibid|ibidem|id)\\b\\.?|^(?:위의|같은)\\s*(?:책|글|논문|곳)", I);
export const NOTE_LEAD = compile("^(?:see also|see|cf\\.|compare)\\s+", I);
// "Op. cit." and its Korean forms stand where a short title would; they name no title.
export const NOTE_OP_CIT = compile("^(?:op\\.?\\s*cit\\.?|앞의\\s*(?:책|글|논문))$", I);

const DENSE_LINE_NUMBER = compile("(?<![\\w./-])(?:[1-9]|[1-9]\\d)(?![\\w./-])");
const NOTE_WORD = compile("[\\w'’\\-]+");

/** An f-string's {value}: str() of it. */
const fstr = (v: unknown) => typeof v === "string" ? v : pyRepr(v);
/** A str method on a value that must be a str (else AttributeError). */
function str(v: unknown): string {
  if (typeof v !== "string") throw new TypeError("AttributeError: object has no attribute of str");
  return v;
}
const isKind = (segment: Obj) => NOTE_KINDS.includes(get(segment, "kind") as string);

/** int() of a run of Unicode decimal digits (\d): each Nd block runs 0 to 9. */
export function decimalInt(s: string): number {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    let lo = 0, hi = DECIMAL.length / 2 - 1, start = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (c < DECIMAL[mid * 2]) hi = mid - 1; else if (c > DECIMAL[mid * 2 + 1]) lo = mid + 1; else { start = DECIMAL[mid * 2]; break; }
    }
    if (start < 0) throw new Error(`ValueError: invalid literal for int(): ${pyRepr(s)}`);
    n = n * 10 + (c - start) % 10;
  }
  return n;
}

/** value[0] for a JSON value: IndexError, KeyError or TypeError as Python's. */
export function item0(v: unknown): any {
  if (Array.isArray(v)) { if (!v.length) throw new Error("IndexError: list index out of range"); return v[0]; }
  if (typeof v === "string") { if (!v) throw new Error("IndexError: string index out of range"); return String.fromCodePoint(v.codePointAt(0)!); }
  if (isDict(v)) throw new Error("KeyError: 0");
  throw new TypeError("TypeError: object is not subscriptable");
}
/** (value or [None])[0] */
export const first = (v: unknown): any => truthy(v) ? item0(v) : null;
/** value[:3] for a JSON value; a dict or a number cannot be sliced. */
function head3(v: unknown): unknown[] {
  if (Array.isArray(v)) return v.slice(0, 3);
  if (typeof v === "string") return Array.from(v).slice(0, 3);
  throw new TypeError("TypeError: unhashable type: 'slice'");
}

export function normalized(value: unknown): string {
  return strip(compile("\\W+").sub(" ", casefold(str(value))));
}

export function withoutDenseLineNumbers(value: string): [string, boolean] {
  const matches = [...DENSE_LINE_NUMBER.finditer(value)];
  if (matches.length < 20) return [value, false];
  return [DENSE_LINE_NUMBER.sub(" ", value), true];
}

export function repairSplitAuthors(value: string, entries: Obj[]): [string, number] {
  let repaired = value, repairCount = 0;
  // Python sorts a set: equal lengths keep its (hash) order; here they keep first appearance.
  const unique = [...new Set(entries.filter(e => truthy(get(e, "author", null))).map(e => strip(fstr(get(e, "author", "")))))];
  const authors = unique.map((a, i) => [a, i] as const).sort((x, y) => cpLength(y[0]) - cpLength(x[0]) || x[1] - y[1]).map(x => x[0]);
  for (const author of authors) {
    const words = splitWhitespace(author);
    const wordPatterns = words.map(word => Array.from(word).map(escape).join("\\s*"));
    const pattern = compile("(?<!\\w)" + wordPatterns.join("\\s+") + "(?!\\w)", I);
    repaired = pattern.sub((m: Match) => {
      if (casefold(m.group(0)!) !== casefold(author)) repairCount++;
      return author;
    }, repaired);
  }
  return [repaired, repairCount];
}

const DOI_START = compile("\\b10\\.\\d{4,9}\\s*/\\s*", I);
const DOI_CONTINUATIONS = [
  compile("(\\b10\\.\\d{4,9}/\\S{1,200}-)\\s+(?=[A-Za-z0-9])", I),
  compile("(\\b10\\.\\d{4,9}/\\S{1,200})\\s+(?=-\\d)", I),
];

export function repairDoiSpacing(value: string): [string, number] {
  let repaired = value, repairCount = 0;
  repaired = DOI_START.sub((m: Match) => {
    const compact = compile("\\s+").sub("", m.group(0)!);
    if (compact !== m.group(0)) repairCount++;
    return compact;
  }, repaired);
  let changed = true;
  while (changed) {
    changed = false;
    for (const pattern of DOI_CONTINUATIONS) {
      let count = 0;
      repaired = pattern.sub((m: Match) => { count++; return m.group(1) ?? ""; }, repaired);
      if (count) { repairCount += count; changed = true; }
    }
  }
  return [repaired, repairCount];
}

type Piece = { locator: any; text: any };

/**
 * Body and bibliography text. The document structure (document-structure.ts) places a
 * bibliography that has a label of its own, or that the agent placed, and leaves out page
 * furniture; notes are body. Otherwise Python's search for the label inside a block applies, and
 * only where that finds nothing does a bibliography found by its entries' form count.
 */
export function partitionSegments(segments: Obj[], structure: Structure = detectStructure({ segments })): [Piece[], Piece[], string[]] {
  const roles = structure.roles;
  const placed = (content: boolean): [Piece[], Piece[], string[]] => {
    const body: Piece[] = [], references: Piece[] = [], warnings: string[] = [];
    for (const [index, segment] of segments.entries()) {
      const role = roles[index], piece = { locator: need(segment, "locator"), text: need(segment, "text") };
      if (role.section === "excluded") continue;
      if (role.section === "references" && !isKind(segment)) { if (role.heading === null) references.push(piece); }
      else body.push(piece);
    }
    if (content) warnings.push("The bibliography was found by the form of its entries, without a heading; check where it starts.");
    else if (roles.find(r => r.section === "references")!.sectionBasis === "agent") warnings.push("The bibliography's place was set by the agent.");
    if (!references.length) warnings.push("The bibliography heading was detected but no reference text followed it.");
    return [body, references, warnings];
  };
  if (roles.some(r => r.section === "references" && r.sectionBasis !== "content")) return placed(false);
  const [body, references, warnings, found] = legacyPartition(segments, roles);
  if (!found && roles.some(r => r.section === "references")) return placed(true);
  return [body, references, warnings];
}

function legacyPartition(segments: Obj[], roles: Structure["roles"]): [Piece[], Piece[], string[], boolean] {
  const body: Piece[] = [], references: Piece[] = [], warnings: string[] = [];
  const boundary = segments.findIndex(s => !isKind(s) && STANDALONE_REFERENCE_HEADING.fullmatch(strip(str(s.text))));
  let found = false;
  for (const [index, segment] of segments.entries()) {
    const text = need(segment, "text");
    if (roles[index]?.section === "excluded") continue;
    if (isKind(segment)) {
      // Notes are not bibliography text, even when a format places them after it.
      body.push({ locator: need(segment, "locator"), text });
      continue;
    }
    if (boundary >= 0) {
      if (index === boundary) { found = true; continue; }
      (index < boundary ? body : references).push({ locator: need(segment, "locator"), text });
      continue;
    }
    if (!found) {
      const match = REFERENCE_HEADING.search(str(text));
      if (["참고문헌", "참고 문헌"].includes(casefold(strip(strip(text), ":： ")))) { found = true; continue; }
      if (match) {
        found = true;
        const before = strip(text.slice(0, match.start())), after = strip(text.slice(match.end()), " :\n\t");
        if (before) body.push({ locator: need(segment, "locator"), text: before });
        if (after) references.push({ locator: need(segment, "locator"), text: after });
        continue;
      }
      body.push({ locator: need(segment, "locator"), text });
    } else {
      references.push({ locator: need(segment, "locator"), text });
    }
  }
  if (!found) warnings.push("No bibliography heading was detected; reference matching is unresolved.");
  if (found && !references.length) warnings.push("The bibliography heading was detected but no reference text followed it.");
  return [body, references, warnings, found];
}

export function citationNumbers(text: string): Set<number> {
  const found = new Set<number>();
  for (const match of NUMBERED_CITATION.finditer(text)) {
    for (let part of compile("[,;]\\s*").split(match.group(1)!) as string[]) {
      part = strip(part);
      const range = compile("(\\d{1,4})\\s*[-–—]\\s*(\\d{1,4})").fullmatch(part);
      if (range) {
        const start = decimalInt(range.group(1)!), end = decimalInt(range.group(2)!);
        if (0 < start && start <= end && end <= 500 && end - start <= 100) for (let n = start; n <= end; n++) found.add(n);
      } else if (isdigit(part) && 0 < decimalInt(part) && decimalInt(part) <= 500) {
        found.add(decimalInt(part));
      }
    }
  }
  return found;
}

export function authorYearKeys(text: string): Set<string> {
  const keys = new Set<string>();
  for (const match of NARRATIVE_CITATION.finditer(text)) keys.add(`${casefold(match.group(1)!)}:${casefold(match.group(2)!)}`);
  for (const group of compile("\\(([^()]{0,300}(?:19|20)\\d{2}[a-z]?[^()]*)\\)").findall(text) as string[]) {
    for (const item of group.split(";")) {
      const surname = compile(SURNAME).search(item);
      if (!surname) continue;
      for (const year of YEAR.findall(item) as string[]) keys.add(`${casefold(surname.group(0)!)}:${casefold(year)}`);
    }
  }
  return keys;
}

const refId = (n: number) => `ref-${String(n).padStart(4, "0")}`;

export function referenceEntries(referenceSegments: Piece[]): [Obj[], string, boolean, number] {
  let raw = referenceSegments.map(item => str(item.text)).join("\n");
  let doiRepairs: number;
  [raw, doiRepairs] = repairDoiSpacing(raw);
  const [joined, normalizedLineNumbers] = withoutDenseLineNumbers(raw);
  if (!strip(joined)) return [[], "unknown", normalizedLineNumbers, doiRepairs];
  const numbered = [...NUMBERED_REFERENCE.finditer(joined)];
  const bracketed = numbered.filter(m => truthy(m.group(1))).length;
  const numberOf = (m: Match) => decimalInt(m.group(1) || m.group(2)!);
  const numbers = numbered.map(numberOf);
  let steps = 0;
  for (let i = 1; i < numbers.length; i++) if (numbers[i] === numbers[i - 1] + 1) steps++;
  const sequential = numbers.length >= 2 && numbers[0] <= 5 && steps >= Math.max(1, numbers.length - 2);
  if (numbered.length >= 2 && (bracketed >= 2 || sequential)) {
    const entries: Obj[] = [];
    numbered.forEach((match, index) => {
      const end = index + 1 < numbered.length ? numbered[index + 1].start() : joined.length;
      const value = strip(joined.slice(match.end(), end));
      if (value) entries.push({ reference_id: refId(entries.length + 1), number: numberOf(match), key: String(numberOf(match)), text: value });
    });
    if (entries.length >= 2) return [entries, "numbered", normalizedLineNumbers, doiRepairs];
  }
  const matches: [number, string, string][] = [...AUTHOR_YEAR_REFERENCE.finditer(joined)].map(m => [m.start(), m.group(1)!, m.group(2)!]);
  matches.push(...[...CORPORATE_AUTHOR_YEAR_REFERENCE.finditer(joined)].map((m): [number, string, string] => [m.start(), m.group(1)!, m.group(2)!]));
  matches.sort((a, b) => a[0] - b[0]);
  const entries = matches.map(([start, author, year], index) => {
    const end = index + 1 < matches.length ? matches[index + 1][0] : joined.length;
    const keyAuthor = splitWhitespace(author)[0];
    return { reference_id: refId(index + 1), key: `${casefold(keyAuthor)}:${casefold(year)}`, author, year, text: strip(joined.slice(start, end)) };
  });
  return [entries, entries.length ? "author_year" : "unknown", normalizedLineNumbers, doiRepairs];
}

export function noteLabel(segment: Obj): string {
  const locator = str(need(segment, "locator")), at = locator.indexOf(":");
  // A PDF note (pdf-pages.ts) is page:N/note:L.
  const pdfNote = /\/note:([^/]+)$/.exec(locator);
  if (pdfNote) return pdfNote[1];
  if (at < 0) throw new Error("IndexError: list index out of range");
  return locator.slice(at + 1);
}

/**
 * Cited works from notes: a note with a year cites a work in full; "Ibid." and short forms
 * (author, or author and short title, without a year) are tied to the one earlier work they
 * name. A note that cannot be tied stays a provisional entry and is reported.
 */
export function noteEntries(segments: Obj[]): [Obj[], Obj[]] {
  const notes = segments.filter(isKind);
  const body = segments.filter(s => !isKind(s)).map(s => str(need(s, "text"))).join(" ");
  const order = [...new Set(NOTE_MARKER.findall(body) as string[])];
  const rank = new Map(order.map((label, i) => [label, i]));
  const ranked = notes.map((n, i) => [rank.get(noteLabel(n)) ?? order.length, i, n] as const);
  ranked.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const sorted = ranked.map(r => r[2]);
  const entries: Obj[] = [], issues: Obj[] = [];
  let previous: Obj[] = [];
  const add = (label: string, text: string, extra: Obj): Obj => {
    // noteMarkers are the references as the text shows them, so a sentence leads to its work.
    const entry = { reference_id: refId(entries.length + 1), key: `note:${label}`, text, noteMarkers: [`[^${label}]`], ...extra };
    entries.push(entry);
    return entry;
  };
  for (const note of sorted) {
    const label = noteLabel(note), text = strip(str(need(note, "text")));
    let parts = text.split(";").map(p => strip(p));
    if (parts.length < 2 || !parts.every(p => YEAR.search(p))) parts = [text];
    const cited: Obj[] = [];
    for (const part of parts) {
      const lead = NOTE_LEAD.sub("", part);
      let matches: Obj[];
      if (NOTE_IBID.match(lead)) {
        matches = previous.length === 1 ? previous : [];
      } else if (YEAR.search(lead)) {
        const year = YEAR.search(lead)!.group(0)!;
        cited.push(add(label, part, { author: strip(lead.split(",")[0]), year }));
        continue;
      } else {
        const chunks = lead.split(",").map(c => strip(c));
        const words = NOTE_WORD.findall(chunks[0]) as string[];
        const surname = casefold(words.length ? words[words.length - 1] : "");
        matches = entries.filter(e => truthy(get(e, "author", null)) && surname
          && (NOTE_WORD.findall(casefold(str(e.author))) as string[]).includes(surname));
        if (matches.length > 1 && chunks.length > 2 && !NOTE_OP_CIT.match(chunks[1])) {
          const title = normalized(chunks[1]);
          matches = matches.filter(e => title && substring(normalized(e.text), title));
        }
      }
      if (matches.length === 1) {
        if (!matches[0].noteMarkers.includes(`[^${label}]`)) matches[0].noteMarkers.push(`[^${label}]`);
        cited.push(matches[0]);
      } else {
        cited.push(add(label, part, { boundaryUnverified: true }));
        issues.push(issue("unresolved_note", `Note ${label} could not be tied to one cited work; inspect it.`, { reference_key: `note:${label}` }));
      }
    }
    previous = cited;
  }
  const labels = sorted.map(noteLabel);
  const labelSet = new Set(labels), orderSet = new Set(order);
  for (const label of [...orderSet].filter(l => !labelSet.has(l)).sort(cpCompare)) {
    issues.push(issue("citation_without_reference", `Note marker [^${label}] has no note text.`, { citation_key: label }));
  }
  for (const label of [...labelSet].filter(l => !orderSet.has(l)).sort(cpCompare)) {
    issues.push(issue("uncited_reference", `Note ${label} is not referenced in the text.`, { reference_key: label }));
  }
  for (const label of [...new Set(labels.filter(x => labels.filter(y => y === x).length > 1))].sort(cpCompare)) {
    issues.push(issue("duplicate_note_label", `Note label ${label} is used twice.`));
  }
  return [entries, issues];
}

export const issue = (kind: string, message: string, extra: Obj = {}): Obj => ({ kind, message, ...extra });

export function localReport(segments: Obj[], structure?: Structure): Obj {
  let [body, referenceSegments, warnings] = partitionSegments(segments, structure);
  let [bodyText, bodyLineNumbers] = withoutDenseLineNumbers(body.map(item => str(item.text)).join("\n"));
  let [entries, style, referenceLineNumbers, preparseDoiRepairs] = referenceEntries(referenceSegments);
  let authorRepairs: number;
  [bodyText, authorRepairs] = repairSplitAuthors(bodyText, entries);
  const normalizations: Obj[] = [];
  if (bodyLineNumbers || referenceLineNumbers) {
    normalizations.push({ kind: "dense_line_numbers_removed", message: "Dense standalone line-number artifacts were removed before matching." });
  }
  if (authorRepairs) {
    normalizations.push({ kind: "split_author_tokens_repaired", count: authorRepairs,
      message: "Author names split by extraction whitespace were repaired before matching." });
  }
  let issues: Obj[] = [];
  if (!referenceSegments.length && segments.some(isKind)) {
    // No bibliography: the notes are where the cited works are named.
    [entries, issues] = noteEntries(segments);
    style = entries.length ? "notes" : style;
    warnings = warnings.filter(w => !w.startsWith("No bibliography heading"));
    if (entries.length) warnings.push("Cited works were read from notes; check how short forms and Ibid. were tied to them.");
  }

  let citationCount: number;
  if (style === "notes") {
    citationCount = NOTE_MARKER.findall(bodyText).length;
  } else if (style === "numbered") {
    const citations = citationNumbers(bodyText);
    const numbers = entries.map(item => item.number as number);
    const referenceNumbers = new Set(numbers);
    const asc = (a: number, b: number) => a - b;
    for (const number of [...citations].filter(n => !referenceNumbers.has(n)).sort(asc)) {
      issues.push(issue("citation_without_reference", `In-text citation [${number}] has no detected bibliography entry.`, { citation_key: String(number) }));
    }
    for (const number of [...referenceNumbers].filter(n => !citations.has(n)).sort(asc)) {
      issues.push(issue("uncited_reference", `Bibliography entry ${number} was not detected in the manuscript body.`, { reference_key: String(number) }));
    }
    for (const number of [...new Set(numbers.filter(n => numbers.filter(m => m === n).length > 1))].sort(asc)) {
      issues.push(issue("duplicate_reference_number", `Reference number ${number} is duplicated.`));
    }
    if (referenceNumbers.size) {
      const low = Math.min(...referenceNumbers), high = Math.max(...referenceNumbers), missing: number[] = [];
      for (let n = low; n <= high; n++) if (!referenceNumbers.has(n)) missing.push(n);
      if (missing.length) issues.push(issue("reference_numbering_gap", `Reference numbering skips ${pyRepr(missing)}.`));
    }
    citationCount = citations.size;
  } else {
    const citations = authorYearKeys(bodyText);
    const referenceKeys = new Set(entries.map(item => item.key as string));
    for (const key of [...citations].filter(k => !referenceKeys.has(k)).sort(cpCompare)) {
      issues.push(issue("citation_without_reference", `In-text author–year citation ${key} has no detected bibliography entry.`, { citation_key: key }));
    }
    for (const key of [...referenceKeys].filter(k => !citations.has(k)).sort(cpCompare)) {
      issues.push(issue("uncited_reference", `Bibliography entry ${key} was not detected in the manuscript body.`, { reference_key: key }));
    }
    for (const key of [...referenceKeys].filter(k => entries.filter(item => item.key === k).length > 1).sort(cpCompare)) {
      issues.push(issue("duplicate_author_year_key", `Reference key ${key} is duplicated.`));
    }
    citationCount = citations.size;
  }

  // Maps: keys are the manuscript's text and DOIs.
  const normalizedEntries = new Map<string, string[]>(), doiEntries = new Map<string, string[]>();
  let doiRepairs = preparseDoiRepairs;
  for (const entry of entries) {
    const n = normalized(entry.text);
    if (!normalizedEntries.has(n)) normalizedEntries.set(n, []);
    normalizedEntries.get(n)!.push(entry.reference_id);
    const [doiText, repairs] = repairDoiSpacing(entry.text);
    doiRepairs += repairs;
    const dois = (DOI.findall(doiText) as string[]).map(value => rstrip(value, ".,;"));
    entry.dois = dois.map(value => value.toLowerCase());
    for (const doi of entry.dois) {
      if (!doiEntries.has(doi)) doiEntries.set(doi, []);
      doiEntries.get(doi)!.push(entry.reference_id);
    }
    for (const token of compile("\\b10\\.\\S+", I).findall(doiText) as string[]) {
      const cleaned = rstrip(token, ".,;");
      if (!DOI.fullmatch(cleaned)) {
        issues.push(issue("malformed_doi", `${entry.reference_id} contains a DOI-like token with invalid syntax.`, { reference_id: entry.reference_id, token: cleaned }));
      }
    }
  }
  for (const ids of normalizedEntries.values()) {
    if (ids.length > 1) issues.push(issue("duplicate_reference", `Duplicate entries detected: ${pyRepr(ids)}.`));
  }
  for (const [doi, ids] of doiEntries) {
    if (ids.length > 1) issues.push(issue("duplicate_doi", `DOI ${doi} appears in entries ${pyRepr(ids)}.`, { doi }));
  }
  if (doiRepairs) {
    normalizations.push({ kind: "doi_spacing_repaired", count: doiRepairs,
      message: "DOI spacing introduced by extraction wrapping was repaired before validation." });
  }
  if (style === "unknown") {
    warnings.push("Citation style or bibliography entries could not be parsed reliably; no clean bill "
      + "of reference consistency can be given.");
  }
  const confidence = entries.length && !warnings.length && !normalizations.length ? "high" : entries.length ? "medium" : "low";
  const anchor = (referenceSegments.length ? referenceSegments : body.length ? body : [{ locator: "unknown", text: "unresolved" }])[0];
  return {
    citation_style: style,
    parse_confidence: confidence,
    citation_count: citationCount,
    reference_count: entries.length,
    entries,
    issues,
    warnings,
    normalizations,
    default_evidence: { locator: anchor.locator, quote: cpSlice(str(anchor.text), 0, 240) },
  };
}

const ALWAYS_SAFE = /^[A-Za-z0-9_.\-~]$/;
/** urllib.parse.quote(value, safe): UTF-8 bytes, all but the unreserved and `safe` as %XX. */
export function quote(value: unknown, safe = "/"): string {
  if (typeof value !== "string") throw new TypeError("TypeError: quote() doesn't support this object");
  if (!wellFormed(value)) throw new Error("UnicodeEncodeError: 'utf-8' codec can't encode character: surrogates not allowed");
  let out = "";
  for (const b of Buffer.from(value, "utf8")) {
    const ch = String.fromCharCode(b);
    out += b < 0x80 && (ALWAYS_SAFE.test(ch) || safe.includes(ch)) ? ch : "%" + b.toString(16).toUpperCase().padStart(2, "0");
  }
  return out;
}
const quotePlus = (value: string) => value.includes(" ") ? quote(value, " ").split(" ").join("+") : quote(value, "");
/** urllib.parse.urlencode over (key, value) pairs; a non-str value is written as str(). */
export const urlencode = (pairs: [string, unknown][]) => pairs.map(([k, v]) => `${quotePlus(k)}=${quotePlus(fstr(v))}`).join("&");

/** text[:500] for a str (or a list, which Python also slices). */
function head500(v: unknown): unknown {
  if (typeof v === "string") return cpSlice(v, 0, 500);
  if (Array.isArray(v)) return v.slice(0, 500);
  throw new TypeError("TypeError: object is not subscriptable");
}

export function metadataUrl(provider: unknown, entry: Obj): [unknown, string] {
  const doi = first(get(entry, "dois", null));
  if (provider === "crossref" && truthy(doi)) return [doi, `https://api.crossref.org/works/${quote(doi, "")}`];
  const query = truthy(doi) ? doi : head500(need(entry, "text"));
  if (provider === "crossref") return [query, "https://api.crossref.org/works?" + urlencode([["query.bibliographic", query], ["rows", 3]])];
  return [query, "https://api.openalex.org/works?" + urlencode([["search", query], ["per-page", 3]])];
}

export function metadataItems(provider: unknown, payload: Obj): Obj[] {
  if (provider === "crossref") {
    const message = truthy(dget(payload, "message")) ? payload.message : {};
    const items = isDict(message) && truthy(get(message, "DOI")) ? [message] : truthy(dget(message, "items")) ? message.items : [];
    return head3(items).filter(isDict).map(item => ({
      doi: get(item, "DOI"),
      title: first(get(item, "title")),
      published: get(item, "published"),
      container_title: first(get(item, "container-title")),
    }));
  }
  const results = truthy(dget(payload, "results")) ? payload.results : [];
  return head3(results).filter(isDict).map(item => {
    const location = truthy(get(item, "primary_location")) ? item.primary_location : {};
    const source = truthy(dget(location, "source")) ? location.source : {};
    return { doi: get(item, "doi"), title: get(item, "display_name"), published: get(item, "publication_date"),
      container_title: dget(source, "display_name") };
  });
}

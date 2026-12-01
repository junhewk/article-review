/**
 * core/src/crp_core/scholarly.py: fixed scholarly API adapters. No model calls, arbitrary URLs or
 * implicit retries. The query plans build every URL from fixed hosts; `execute` sends one GET of a
 * plan's URL (reference_agent revalidates the plan first), never following a redirect, with
 * httpx's 15-second limits and a 2,000,000-byte cap on the body, spaced per provider group.
 *
 * A provider's reply is read as Python reads it: json.loads (NaN and the infinities accepted, the
 * last of a repeated key kept), ElementTree for Atom, EFetch and JATS XML. The errors a malformed
 * reply raises in Python are thrown here as PyError with Python's exception name as `kind` and
 * str(exc) as the message, because callers save that text (reference_agent's record["error"],
 * the integrity audit's row["error"]); `contractError` and `auditError` tell which of them each
 * caller's `except` clause catches.
 */
import { createHash } from "node:crypto";
import { CorrectableToolInput, ReviewError } from "./errors.ts";
import { pyRepr } from "./language.ts";
import { dumps, floatRepr } from "./compat/json.ts";
import { compile, I } from "./compat/regex.ts";
import { casefold, cpLength, cpOffset, cpSlice, isalnum, isdigit, rstrip, strip } from "./compat/text.ts";
import { Element, XmlError, fromstring } from "./compat/etree.ts";
import { DOI, quote, urlencode } from "./references.ts";
import { abstractOf, hash } from "./reference-review.ts";
import { updateNotices } from "./update-notices.ts";
import { isDict, same, truthy } from "./python-values.ts";
import { unpaywallEmail } from "./scholarly-settings.ts";

type Obj = Record<string, any>;

export const MAX_BYTES = 2_000_000;
/** httpx's timeout=15: each of connect, write, every read and the pool may take 15 seconds. */
export const TIMEOUT_SECONDS = 15;

// ---------------------------------------------------------------------------------------------
// Python's operations on decoded JSON, with Python's exception names and texts.

/** A Python exception other than ReviewError: `kind` is its class name, the message is str(exc). */
export class PyError extends Error {
  constructor(readonly kind: string, message: string) { super(message); this.name = kind; }
}

/** Python's exception classes that are ValueError (or a subclass of it). */
const VALUE_ERRORS = new Set(["ValueError", "JSONDecodeError", "UnicodeEncodeError", "UnicodeDecodeError", "EntitiesForbidden", "DTDForbidden", "ExternalReferenceForbidden"]);
/** Whether `except (ReviewError, ValueError, KeyError, TypeError, AttributeError)` catches e (reference_integrity). */
export const auditError = (e: unknown): boolean => e instanceof ReviewError
  || e instanceof PyError && (VALUE_ERRORS.has(e.kind) || ["KeyError", "TypeError", "AttributeError"].includes(e.kind));
/**
 * Whether reference_agent's `except (ValueError, KeyError, TypeError, AttributeError, ParseError,
 * DefusedXmlException, ReviewError)` catches e.
 */
export const contractError = (e: unknown): boolean => auditError(e) || e instanceof PyError && e.kind === "ParseError";

/** type(v).__name__ for a JSON value. */
export function typeName(v: unknown): string {
  if (v === null || v === undefined) return "NoneType";
  if (typeof v === "boolean") return "bool";
  if (typeof v === "number") return Number.isInteger(v) ? "int" : "float";
  if (typeof v === "string") return "str";
  if (Array.isArray(v)) return "list";
  if (v instanceof Element) return "Element";
  return "dict";
}

/** repr(v) for a JSON value (floats as Python writes them; nan and inf as str() does). */
export function repr(v: unknown): string {
  if (typeof v === "number") {
    if (Number.isNaN(v)) return "nan";
    if (!Number.isFinite(v)) return v > 0 ? "inf" : "-inf";
    if (Number.isSafeInteger(v)) return String(v);
    return Number.isInteger(v) ? BigInt(v).toString() : floatRepr(v);
  }
  if (Array.isArray(v)) return `[${v.map(repr).join(", ")}]`;
  if (isDict(v)) return `{${Object.entries(v).map(([k, x]) => `${repr(k)}: ${repr(x)}`).join(", ")}}`;
  return pyRepr(v);
}

/** str(v) */
export const str = (v: unknown): string => typeof v === "string" ? v : repr(v);

/** v[k] */
export function item(v: unknown, k: string | number): any {
  if (isDict(v)) {
    if (typeof k === "string" && Object.hasOwn(v, k)) return v[k];
    throw new PyError("KeyError", repr(k));
  }
  if (Array.isArray(v) || typeof v === "string") {
    const list = typeof v === "string" ? [...v] : v;
    if (typeof k !== "number") {
      throw new PyError("TypeError", typeof v === "string" ? `string indices must be integers, not '${typeName(k)}'` : `list indices must be integers or slices, not ${typeName(k)}`);
    }
    const i = k < 0 ? list.length + k : k;
    if (i < 0 || i >= list.length) throw new PyError("IndexError", `${typeof v === "string" ? "string" : "list"} index out of range`);
    return list[i];
  }
  throw new PyError("TypeError", `'${typeName(v)}' object is not subscriptable`);
}

/** v.get(k, fallback) */
export function pget(v: unknown, k: unknown, fallback: unknown = null): any {
  if (!isDict(v)) throw new PyError("AttributeError", `'${typeName(v)}' object has no attribute 'get'`);
  if (k !== null && typeof k === "object") throw new PyError("TypeError", `unhashable type: '${typeName(k)}'`);
  return typeof k === "string" && Object.hasOwn(v, k) ? v[k] : fallback;
}

/** v[:n] */
export function head(v: unknown, n: number): any {
  if (Array.isArray(v)) return v.slice(0, n);
  if (typeof v === "string") return cpSlice(v, 0, n);
  if (isDict(v)) throw new PyError("TypeError", "unhashable type: 'slice'");
  throw new PyError("TypeError", `'${typeName(v)}' object is not subscriptable`);
}

/** What `for x in v` visits. */
export function iterate(v: unknown): any[] {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") return [...v];
  if (isDict(v)) return Object.keys(v);
  throw new PyError("TypeError", `'${typeName(v)}' object is not iterable`);
}

/** a + b where one of them is a str. */
export function concat(a: unknown, b: unknown): string {
  if (typeof a === "string") {
    if (typeof b === "string") return a + b;
    throw new PyError("TypeError", `can only concatenate str (not "${typeName(b)}") to str`);
  }
  if (Array.isArray(a)) throw new PyError("TypeError", `can only concatenate list (not "${typeName(b)}") to list`);
  throw new PyError("TypeError", `unsupported operand type(s) for +: '${typeName(a)}' and '${typeName(b)}'`);
}

/** sep.join(parts) */
export function join(sep: string, parts: unknown[]): string {
  parts.forEach((p, i) => { if (typeof p !== "string") throw new PyError("TypeError", `sequence item ${i}: expected str instance, ${typeName(p)} found`); });
  return parts.join(sep);
}

/** A str method's receiver: anything else has no such attribute. */
export function strOf(v: unknown, method: string): string {
  if (typeof v !== "string") throw new PyError("AttributeError", `'${typeName(v)}' object has no attribute '${method}'`);
  return v;
}

/** A re function's subject. */
function subject(v: unknown): string {
  if (typeof v !== "string") throw new PyError("TypeError", `expected string or bytes-like object, got '${typeName(v)}'`);
  return v;
}

/** `needle in hay` */
export function pyIn(needle: unknown, hay: unknown): boolean {
  if (typeof hay === "string") {
    if (typeof needle !== "string") throw new PyError("TypeError", `'in <string>' requires string as left operand, not ${typeName(needle)}`);
    return hay.includes(needle) && substringAt(hay, needle);
  }
  if (Array.isArray(hay)) return hay.some(x => same(x, needle));
  if (isDict(hay)) {
    if (needle !== null && typeof needle === "object") throw new PyError("TypeError", `unhashable type: '${typeName(needle)}'`);
    return typeof needle === "string" && Object.hasOwn(hay, needle);
  }
  throw new PyError("TypeError", `argument of type '${typeName(hay)}' is not iterable`);
}
const high = (c: number) => c >= 0xd800 && c <= 0xdbff, low = (c: number) => c >= 0xdc00 && c <= 0xdfff;
const splits = (s: string, u: number) => u > 0 && u < s.length && high(s.charCodeAt(u - 1)) && low(s.charCodeAt(u));
/** A match by code point: never half of a surrogate pair, as Python's `in`. */
function substringAt(s: string, sub: string): boolean {
  for (let at = s.indexOf(sub); at >= 0; at = s.indexOf(sub, at + 1)) if (!splits(s, at) && !splits(s, at + sub.length)) return true;
  return false;
}

/** int(v) */
export function pyInt(v: unknown): number {
  if (typeof v === "boolean") return Number(v);
  if (typeof v === "number") {
    if (Number.isNaN(v)) throw new PyError("ValueError", "cannot convert float NaN to integer");
    if (!Number.isFinite(v)) throw new PyError("OverflowError", "cannot convert float infinity to integer");
    return Math.trunc(v);
  }
  if (typeof v === "string") {
    const body = strip(v), m = /^([+-]?)((?:\p{Nd}_?)*\p{Nd})$/u.exec(body);
    if (!m || /^_|__/.test(m[2])) throw new PyError("ValueError", `invalid literal for int() with base 10: ${repr(v)}`);
    // Unicode's decimal digits come in runs of whole tens, each from its zero.
    const digits = [...m[2].replace(/_/g, "")].map(d => {
      const c = d.codePointAt(0)!;
      let start = c;
      while (/\p{Nd}/u.test(String.fromCodePoint(start - 1))) start--;
      return String((c - start) % 10);
    }).join("");
    return Number(m[1] + digits);
  }
  throw new PyError("TypeError", `int() argument must be a string, a bytes-like object or a real number, not '${typeName(v)}'`);
}

/** "x or y" */
const or = (...values: unknown[]): any => { for (const v of values.slice(0, -1)) if (truthy(v)) return v; return values[values.length - 1]; };

/** _hash, with str.encode()'s error for a lone surrogate. */
function hashOf(value: unknown): string {
  const text = dumps(value, { sortKeys: true, ensureAscii: false });
  encodable(text);
  return hash(value);
}
/** str.encode(): a lone surrogate is UnicodeEncodeError, named by its code point position. */
export function encodable(text: string): void {
  const cps = [...text];
  const bad = (ch: string) => ch.length === 1 && (high(ch.charCodeAt(0)) || low(ch.charCodeAt(0)));
  const start = cps.findIndex(bad);
  if (start < 0) return;
  let end = start;
  while (end + 1 < cps.length && bad(cps[end + 1])) end++;
  const where = end === start ? `character '\\u${cps[start].charCodeAt(0).toString(16)}' in position ${start}` : `characters in position ${start}-${end}`;
  throw new PyError("UnicodeEncodeError", `'utf-8' codec can't encode ${where}: surrogates not allowed`);
}

// ---------------------------------------------------------------------------------------------
// json.loads, as CPython 3.11's scanner reads a str: positions and messages are Python's.

const WS = " \t\n\r";
/** json.loads(body): Python's value, or JSONDecodeError with Python's message. */
export function loads(body: unknown): any {
  if (typeof body !== "string") throw new PyError("TypeError", `the JSON object must be str, bytes or bytearray, not ${typeName(body)}`);
  // JSON.parse reads every document Python's scanner reads alike, except NaN and the infinities,
  // which it refuses; then the scanner below answers, with Python's error if there is one.
  // An integer of over 4300 digits is Python's ValueError, where JSON.parse reads Infinity.
  if (!body.startsWith("\ufeff") && !/[0-9]{4301}/.test(body)) {
    try { return JSON.parse(body); } catch { /* the scanner decides */ }
  }
  return scan(body);
}

function scan(s: string): any {
  const fail = (message: string, u: number): never => {
    const pos = cpOffset(s, u), line = s.slice(0, u).split("\n").length;
    const nl = s.lastIndexOf("\n", u - 1), col = nl < 0 || u === 0 ? pos + 1 : pos - cpOffset(s, nl);
    throw new PyError("JSONDecodeError", `${message}: line ${line} column ${col} (char ${pos})`);
  };
  const stop = (u: number): never => fail("Expecting value", u);
  const n = s.length;
  const ws = (i: number) => { while (i < n && WS.includes(s[i])) i++; return i; };
  const hex = (i: number) => /^[0-9a-fA-F]{4}$/.test(s.slice(i, i + 4)) ? parseInt(s.slice(i, i + 4), 16) : -1;
  const string = (end: number): [string, number] => {
    const begin = end - 1;
    let out = "";
    for (;;) {
      let next = end;
      for (; next < n; next++) {
        const d = s[next];
        if (d === '"' || d === "\\") break;
        if (d.charCodeAt(0) <= 0x1f) fail("Invalid control character at", next);
      }
      if (next >= n) fail("Unterminated string starting at", begin);
      out += s.slice(end, next);
      const c = s[next];
      next++;
      if (c === '"') return [out, next];
      if (next === n) fail("Unterminated string starting at", begin);
      const e = s[next];
      if (e !== "u") {
        const simple: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
        end = next + 1;
        if (!Object.hasOwn(simple, e)) fail("Invalid \\escape", end - 2);
        out += simple[e];
        continue;
      }
      next++;
      end = next + 4;
      if (end >= n) fail("Invalid \\uXXXX escape", next - 1);
      let code = hex(next);
      if (code < 0) fail("Invalid \\uXXXX escape", end - 5);
      if (high(code) && end + 6 < n && s[end] === "\\" && s[end + 1] === "u") {
        const second = hex(end + 2);
        if (second < 0) fail("Invalid \\uXXXX escape", end + 1);
        if (low(second)) { out += String.fromCharCode(code, second); end += 6; continue; }
      }
      out += String.fromCharCode(code);
    }
  };
  const value = (i: number): [any, number] => {
    if (i >= n) stop(i);
    const c = s[i];
    if (c === '"') return string(i + 1);
    if (c === "{") {
      const obj: Obj = {};
      i = ws(i + 1);
      if (i >= n || s[i] !== "}") for (;;) {
        if (i >= n || s[i] !== '"') fail("Expecting property name enclosed in double quotes", i);
        const [k, after] = string(i + 1);
        i = ws(after);
        if (i >= n || s[i] !== ":") fail("Expecting ':' delimiter", i);
        i = ws(i + 1);
        const [v, end] = value(i);
        // A repeated key keeps its first place and its last value, as a dict does.
        Object.defineProperty(obj, k, { value: v, enumerable: true, writable: true, configurable: true });
        i = ws(end);
        if (i < n && s[i] === "}") break;
        if (i >= n || s[i] !== ",") fail("Expecting ',' delimiter", i);
        i = ws(i + 1);
      }
      return [obj, i + 1];
    }
    if (c === "[") {
      const list: any[] = [];
      i = ws(i + 1);
      if (i >= n || s[i] !== "]") for (;;) {
        const [v, end] = value(i);
        list.push(v);
        i = ws(end);
        if (i < n && s[i] === "]") break;
        if (i >= n || s[i] !== ",") fail("Expecting ',' delimiter", i);
        i = ws(i + 1);
      }
      return [list, i + 1];
    }
    for (const [word, v] of [["null", null], ["true", true], ["false", false], ["NaN", NaN], ["Infinity", Infinity], ["-Infinity", -Infinity]] as const) {
      if (s.startsWith(word, i)) return [v, i + word.length];
    }
    const m = /-?(?:0|[1-9][0-9]*)(\.[0-9]+)?([eE][-+]?[0-9]+)?/y;
    m.lastIndex = i;
    const found = m.exec(s);
    if (!found) stop(i);
    if (!found![1] && !found![2] && found![0].replace("-", "").length > 4300) {
      throw new PyError("ValueError", `Exceeds the limit (4300 digits) for integer string conversion: value has ${found![0].replace("-", "").length} digits; use sys.set_int_max_str_digits() to increase the limit`);
    }
    return [Number(found![0]), i + found![0].length];
  };
  if (s.startsWith("\ufeff")) fail("Unexpected UTF-8 BOM (decode using utf-8-sig)", 0);
  const [result, end] = value(ws(0));
  const rest = ws(end);
  if (rest !== n) fail("Extra data", rest);
  return result;
}

// ---------------------------------------------------------------------------------------------
// ElementTree: fromstring (through defusedxml) and the ElementPath the replies are read with.

/** ET.fromstring(body) on a str: XML's line ends read as "\n", errors as ParseError. */
export function xml(body: unknown): Element {
  if (typeof body !== "string") throw new PyError("TypeError", `a bytes-like object is required, not '${typeName(body)}'`);
  const text = body.replace(/\r\n?/g, "\n");
  // Character data outside the document element is not well-formed (expat: "syntax error",
  // "junk after document element"), which the parser underneath would drop.
  const lead = text.replace(/^\ufeff/, "");
  if (/[^ \t\n\r]/.test(lead.slice(0, lead.indexOf("<") < 0 ? lead.length : lead.indexOf("<")))) throw new PyError("ParseError", "syntax error: line 1, column 0");
  // A character XML 1.0 does not allow (expat: "not well-formed (invalid token)").
  if (/[^\t\n\r\x20-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u.test(text)) throw new PyError("ParseError", "not well-formed (invalid token)");
  // After it, only whitespace, comments and processing instructions.
  let end = text.length;
  for (let before = -1; before !== end;) {
    before = end;
    while (end > 0 && " \t\n\r".includes(text[end - 1])) end--;
    const tail = text.slice(Math.max(0, end - 3), end);
    if (tail === "-->" && text.lastIndexOf("<!--", end - 3) >= 0) end = text.lastIndexOf("<!--", end - 3);
    else if (tail.endsWith("?>") && text.lastIndexOf("<?", end - 2) >= 0) end = text.lastIndexOf("<?", end - 2);
  }
  if (end > 0 && text[end - 1] !== ">") throw new PyError("ParseError", "junk after document element");
  try { return fromstring(text); } catch (e) {
    if (e instanceof XmlError) {
      throw new PyError(e.message === "entity declarations are not accepted" ? "EntitiesForbidden" : "ParseError", e.message);
    }
    throw e;
  }
}

type Step = { axis: "self" | "child" | "descendant"; tag: string; attr?: [string, string] };
const paths = new Map<string, Step[]>();
/** An ElementPath of tags, ".", "//" and [@name='value'], with prefixes from `ns`. */
function compilePath(path: string, ns: Record<string, string> = {}): Step[] {
  const cacheKey = path + "\u0000" + JSON.stringify(ns);
  const known = paths.get(cacheKey);
  if (known) return known;
  const steps: Step[] = [];
  let i = 0, descendant = false;
  while (i < path.length) {
    if (path[i] === "/") {
      if (path[i + 1] === "/") { descendant = true; i += 2; } else i++;
      continue;
    }
    let name = "";
    while (i < path.length && path[i] !== "/" && path[i] !== "[") {
      if (path[i] === "{") { const close = path.indexOf("}", i); name += path.slice(i, close + 1); i = close + 1; } else name += path[i++];
    }
    let attr: [string, string] | undefined;
    if (path[i] === "[") {
      const close = path.indexOf("]", i), m = /^\[@([^=]+)='([^']*)'\]$/.exec(path.slice(i, close + 1));
      if (!m) throw new Error(`unsupported path ${path}`);
      attr = [m[1], m[2]]; i = close + 1;
    }
    const colon = name.startsWith("{") ? -1 : name.indexOf(":");
    if (colon > 0) {
      const uri = ns[name.slice(0, colon)];
      if (uri === undefined) throw new Error(`prefix ${name.slice(0, colon)} not found in prefix map`);
      name = `{${uri}}${name.slice(colon + 1)}`;
    }
    steps.push(name === "." ? { axis: "self", tag: name } : { axis: descendant ? "descendant" : "child", tag: name, attr });
    descendant = false;
  }
  paths.set(cacheKey, steps);
  return steps;
}

/** elem.findall(path, namespaces) */
export function findall(elem: Element, path: string, ns?: Record<string, string>): Element[] {
  let result: Element[] = [elem];
  for (const step of compilePath(path, ns)) {
    if (step.axis === "self") continue;
    const next: Element[] = [];
    for (const e of result) {
      if (step.axis === "child") { for (const c of e.children) if (c.tag === step.tag) next.push(c); } else for (const d of e.iter(step.tag)) if (d !== e) next.push(d);
    }
    result = step.attr ? next.filter(e => e.get(step.attr![0]) === step.attr![1]) : next;
  }
  return result;
}
/** elem.find(path, namespaces) */
export const find = (elem: Element, path: string, ns?: Record<string, string>): Element | null => findall(elem, path, ns)[0] ?? null;
/** elem.findtext(path, namespaces=ns): None without a match, "" for an element without text. */
export function findtext(elem: Element, path: string, ns?: Record<string, string>): string | null {
  const found = find(elem, path, ns);
  return found === null ? null : found.text ?? "";
}
/** elem.itertext(): each nonempty text and tail, in document order. */
export function itertext(elem: Element): string[] {
  const out: string[] = [];
  const walk = (e: Element) => {
    if (e.text) out.push(e.text);
    for (const c of e.children) { walk(c); if (c.tail) out.push(c.tail); }
  };
  walk(elem);
  return out;
}
/** x.attr on a find() result that may be None. */
function present(e: Element | null, attribute: string): Element {
  if (e === null) throw new PyError("AttributeError", `'NoneType' object has no attribute '${attribute}'`);
  return e;
}

// ---------------------------------------------------------------------------------------------
// Identifiers and plans.

export function norm(value: unknown): string {
  let out = "";
  for (const c of str(value)) if (isalnum(c)) out += casefold(c);
  return out;
}

const removePrefix = (s: string, prefix: string) => s.startsWith(prefix) ? s.slice(prefix.length) : s;
export function doi(value: unknown): string {
  return rstrip(removePrefix(removePrefix(str(or(value, "")).toLowerCase(), "https://doi.org/"), "http://doi.org/"), ".,;");
}

// Identifier grammar only, not a lexical/regex audit of Korean arguments.
const ARXIV = compile("(?:arxiv\\s*:|arxiv\\.org/(?:abs|pdf)/|10\\.48550/arxiv\\.)\\s*([0-9]{4}\\.[0-9]{4,5}(?:v[0-9]+)?|[a-z.-]+/[0-9]{7}(?:v[0-9]+)?)", I);
const VERSION_SUFFIX = compile("v[0-9]+$");
export function arxivId(text: unknown): string {
  const match = ARXIV.search(subject(text));
  return match ? match.group(1)!.toLowerCase() : "";
}

export function fields(entry: unknown, params: unknown): Obj {
  const result: Obj = {};
  for (const k of ["title", "author", "year"]) {
    const value = pget(params, k, "");
    if (typeof value !== "string" || cpLength(value) > 300 || (truthy(value) && !pyIn(value, item(entry, "text")))) {
      // A mis-copied field is the task's to correct, within its correction allowance.
      throw new CorrectableToolInput("Bibliographic fields must be exact substrings of this saved reference; "
        + k + " is not. Copy it from the entry's text.", { field: k, entry: item(entry, "text") });
    }
    result[k] = strip(value);
  }
  const dois = pget(entry, "dois");
  const found = truthy(dois) ? dois : (() => { const all = DOI.findall(subject(item(entry, "text"))); return all.length ? all : [""]; })();
  result.doi = doi(item(found, 0));
  result.arxivId = arxivId(item(entry, "text"));
  if (result.doi.startsWith("10.48550/arxiv.")) result.doi = VERSION_SUFFIX.sub("", result.doi);
  if (!result.doi && !result.arxivId && cpLength(result.title) < 5) throw new ReviewError("Supply an exact title excerpt from this bibliography entry");
  return result;
}

const WORDS = compile("[\\w-]+");
const EUROPEPMC = "https://www.ebi.ac.uk/europepmc/webservices/rest/search";
const ARXIV_API = "https://export.arxiv.org/api/query";
const unquoted = (s: string) => s.split('"').join("");

export function plans(entry: unknown, params: unknown): Obj[] {
  const f = fields(entry, params);
  const d: string = f.doi, title: string = f.title;
  const result: Obj[] = [];
  const add = (provider: string, url: string, query: [string, unknown][] | null = null) => {
    result.push({ provider, url: url + (query ? "?" + urlencode(query) : ""), referenceId: item(entry, "reference_id"), fields: f });
  };
  if (f.arxivId) add("arxiv", ARXIV_API, [["id_list", f.arxivId]]);
  if (d) {
    if (d.startsWith("10.1101/")) {
      for (const server of ["biorxiv", "medrxiv"]) add(server, "https://api.biorxiv.org/details/" + server + "/" + quote(d, "/") + "/na/json");
    }
    if (d.startsWith("10.48550/arxiv.")) {
      add("datacite", "https://api.datacite.org/dois/" + quote(d, ""));
      add("arxiv", ARXIV_API, [["id_list", d.slice(d.indexOf("arxiv.") + "arxiv.".length)]]);
    } else {
      add("crossref", "https://api.crossref.org/works/" + quote(d, ""));
    }
    add("europepmc", EUROPEPMC, [["query", 'DOI:"' + d + '"'], ["format", "json"], ["resultType", "core"], ["pageSize", 5]]);
    add("openalex", "https://api.openalex.org/works/https://doi.org/" + quote(d, ""));
    if (!d.startsWith("10.48550/arxiv.")) add("datacite", "https://api.datacite.org/dois/" + quote(d, ""));
  } else {
    const q: [string, unknown][] = [["query.bibliographic", title], ["rows", 5]];
    if (f.author) q.push(["query.author", f.author]);
    add("crossref", "https://api.crossref.org/works", q);
    // Provider syntax is host-generated, never model-authored query language.
    const words = WORDS.findall(title) as string[];
    const tokens = words.slice(0, 18).filter(w => cpLength(w) > 2).map(w => w + "[Title]").join(" AND ");
    if (tokens) add("pubmed", "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi", [["db", "pubmed"], ["term", tokens], ["retmode", "json"], ["retmax", 5]]);
    add("europepmc", EUROPEPMC, [["query", 'TITLE:"' + unquoted(title) + '"'], ["format", "json"], ["resultType", "core"], ["pageSize", 5]]);
    add("openalex", "https://api.openalex.org/works", [["search", title], ["per_page", 5]]);
    let query = 'titles.title:"' + unquoted(title) + '"';
    if (f.author) query += ' AND creators.name:"' + unquoted(f.author) + '"';
    if (isdigit(f.year)) query += " AND publicationYear:" + f.year;
    add("datacite", "https://api.datacite.org/dois", [["query", query], ["page[size]", 5]]);
    add("arxiv", ARXIV_API, [["search_query", 'ti:"' + unquoted(title) + '"'], ["max_results", 5]]);
  }
  for (const plan of result) {
    plan.key = hashOf(plan);
    plan.kind = "metadata";
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// Replies into candidates.

export function candidate(provider: unknown, rid: unknown, title: unknown, authors: unknown, year: unknown, abstract: unknown = null, extra: Obj = {}): Obj {
  if (!truthy(rid) || typeof title !== "string" || !strip(title)) throw new ReviewError("API candidate lacks an identifier or title");
  if (cpLength(title) > 4000 || !Array.isArray(authors) || authors.some(a => typeof a !== "string")) throw new ReviewError("Malformed bibliographic candidate");
  const row: Obj = {
    provider,
    identifier: str(rid),
    title: strip(title),
    authors: [...authors],
    authorsTruncated: null,
    year: cpSlice(str(or(year, "")), 0, 4),
    abstract: truthy(abstract) ? cpSlice(str(abstract), 0, 40000) : null,
  };
  for (const [k, v] of Object.entries(extra)) row[k] = v;
  row.id = "candidate-" + hashOf(row).slice(0, 24);
  return row;
}

const ATOM = { a: "http://www.w3.org/2005/Atom", o: "http://a9.com/-/spec/opensearch/1.1/" };
const ARXIV_DOI = "{http://arxiv.org/schemas/atom}doi", ARXIV_JOURNAL = "{http://arxiv.org/schemas/atom}journal_ref";
/** x.get(k, {}) chained, as `r.get("journalInfo", {}).get("journal", {})`. */
const chain = (v: unknown, ...keys: [string, unknown][]): any => keys.reduce((at, [k, fallback]) => pget(at, k, fallback), v);

/** Response contracts distinguish errors, empty lists and identifiable source candidates. */
export function normalize(provider: unknown, body: unknown): Obj[] {
  if (provider === "arxiv") {
    const root = xml(body);
    if (root.tag !== "{" + ATOM.a + "}feed") throw new ReviewError("arXiv did not return Atom XML");
    const rows: Obj[] = [];
    for (const e of findall(root, "a:entry", ATOM)) {
      let aid = or(findtext(e, "a:id", ATOM), "");
      if (!aid.includes("/abs/")) throw new ReviewError("arXiv returned an error entry");
      aid = aid.slice(aid.indexOf("/abs/") + 5);
      const title = findtext(e, "a:title", ATOM);
      const authors = findall(e, "a:author", ATOM).map(a => or(findtext(a, "a:name", ATOM), ""));
      const published = findtext(e, "a:published", ATOM), summary = findtext(e, "a:summary", ATOM);
      rows.push(candidate(provider, aid, title, authors, published, summary, {
        arxivId: aid,
        doi: "10.48550/arxiv." + VERSION_SUFFIX.sub("", aid).toLowerCase(),
        version: aid,
        publishedDoi: doi(findtext(e, ARXIV_DOI)),
        publicationType: "preprint",
        publicationLink: findtext(e, ARXIV_JOURNAL),
        bibliography: {
          dates: { posted: findtext(e, "a:published", ATOM) },
          journal: [],
          relations: { publishedDoi: doi(findtext(e, ARXIV_DOI)) },
        },
      }));
    }
    if (!rows.length && find(root, "o:totalResults", ATOM) === null) throw new ReviewError("arXiv response lacks result count");
    return rows.slice(0, 5);
  }
  const p = loads(body);
  if (!isDict(p) || Object.hasOwn(p, "error") || Object.hasOwn(p, "errors")) throw new ReviewError("Scholarly API returned an error envelope");
  if (provider === "pubmed") {
    const search = item(p, "esearchresult");
    if (truthy(pget(search, "error")) || truthy(pget(search, "ERROR"))) throw new ReviewError("PubMed search query failed");
    // PMID candidates are enriched by a separately logged fixed EFetch operation.
    return iterate(item(search, "idlist")).map(x => ({
      id: concat("pmid-", x), identifier: x, pmid: x, provider, title: concat("PMID ", x),
      authors: [], year: "", doi: "", abstract: null, needsMetadata: true,
    }));
  }
  if (provider === "crossref") {
    const msg = item(p, "message");
    const rows = pget(msg, "items", [msg]);
    return iterate(head(rows, 5)).map(r => {
      const rid = doi(item(r, "DOI"));
      const title = item(item(r, "title"), 0);
      const authors = iterate(pget(r, "author", [])).map(a => {
        const name = pget(a, "name");
        return truthy(name) ? name : join(" ", [pget(a, "given"), pget(a, "family")].filter(truthy));
      });
      const year = item(item(pget(or(pget(r, "published"), {}), "date-parts", [[""]]), 0), 0);
      const abstract = abstractOf("crossref", r);
      const dates: Obj = {};
      for (const k of ["published", "published-online", "published-print", "posted", "issued"]) if (Object.hasOwn(r, k)) dates[k] = r[k];
      const notices = updateNotices("crossref", r);
      return candidate(provider, rid, title, authors, year, abstract, {
        doi: doi(item(r, "DOI")),
        publicationType: pget(r, "type", "unknown"),
        ...(notices.length ? { notices } : {}),
        bibliography: {
          journal: pget(r, "container-title", []),
          journalAbbreviations: pget(r, "short-container-title", []),
          issn: pget(r, "ISSN", []),
          volume: pget(r, "volume", ""),
          issue: pget(r, "issue", ""),
          pages: pget(r, "page", ""),
          articleNumber: pget(r, "article-number", ""),
          dates,
          relations: pget(r, "relation", {}),
          authors: pget(r, "author", []),
        },
      });
    });
  }
  if (provider === "openalex") {
    const rows = Object.hasOwn(p, "meta") ? item(p, "results") : [p];
    return iterate(head(rows, 5)).map(r => {
      const rid = item(r, "id"), title = item(r, "display_name");
      const authors = iterate(pget(r, "authorships", [])).map(a => item(item(a, "author"), "display_name"));
      const year = pget(r, "publication_year");
      const abstract = abstractOf("openalex", r);
      const pmcid = strOf(or(pget(pget(r, "ids", {}), "pmcid"), ""), "rsplit");
      const source = () => or(pget(or(pget(r, "primary_location"), {}), "source"), {});
      const journal = [pget(source(), "display_name", "")];
      const published = pget(r, "publication_date");
      const issn = pget(source(), "issn", []);
      const biblio: Obj = {};
      for (const [k, v] of [["volume", "volume"], ["issue", "issue"]]) biblio[k] = pget(pget(r, "biblio", {}), v, "");
      const pages = join("-", [pget(pget(r, "biblio", {}), "first_page"), pget(pget(r, "biblio", {}), "last_page")].filter(truthy));
      const notices = updateNotices("openalex", r);
      return candidate(provider, rid, title, authors, year, abstract, {
        doi: doi(pget(r, "doi")),
        publicationType: pget(r, "type", "unknown"),
        ...(notices.length ? { notices } : {}),
        pmcid: pmcid.slice(pmcid.lastIndexOf("/") + 1),
        publicationLink: null,
        bibliography: { journal, dates: { published }, issn, ...biblio, pages },
      });
    });
  }
  if (provider === "datacite") {
    const data = item(p, "data");
    const rows = Array.isArray(data) ? item(p, "data") : [item(p, "data")];
    return iterate(head(rows, 5)).map(r => {
      const attrs = () => item(r, "attributes");
      const rid = doi(item(attrs(), "doi"));
      const title = item(item(item(attrs(), "titles"), 0), "title");
      const authors = iterate(pget(attrs(), "creators", [])).map(a => pget(a, "name", ""));
      const year = pget(attrs(), "publicationYear");
      let abstract: unknown = null;
      for (const d of iterate(pget(attrs(), "descriptions", []))) {
        if (same(pget(d, "descriptionType"), "Abstract")) { abstract = item(d, "description"); break; }
      }
      return candidate(provider, rid, title, authors, year, abstract, {
        doi: doi(item(attrs(), "doi")),
        publicationType: pget(pget(attrs(), "types", {}), "resourceTypeGeneral", "unknown"),
        bibliography: {
          dates: { published: str(or(pget(attrs(), "publicationYear"), "")) },
          authors: pget(attrs(), "creators", []),
          relations: pget(attrs(), "relatedIdentifiers", []),
          journal: [],
        },
      });
    });
  }
  if (provider === "europepmc") {
    pyInt(item(p, "hitCount"));
    return iterate(head(item(item(p, "resultList"), "result"), 5)).map(r => {
      const rid = concat(concat(item(r, "source"), ":"), item(r, "id"));
      const title = item(r, "title");
      const authors = strOf(or(pget(r, "authorString"), ""), "split").split(", ");
      const year = pget(r, "pubYear"), abstract = pget(r, "abstractText");
      return candidate(provider, rid, title, authors, year, abstract, {
        doi: doi(pget(r, "doi")),
        pmcid: pget(r, "pmcid", ""),
        pmid: same(item(r, "source"), "MED") ? item(r, "id") : "",
        publicationType: same(item(r, "source"), "PPR") ? "preprint" : "indexed-article",
        bibliography: {
          journal: [chain(r, ["journalInfo", {}], ["journal", {}], ["title", ""])],
          journalAbbreviations: [chain(r, ["journalInfo", {}], ["journal", {}], ["medlineAbbreviation", ""])],
          volume: chain(r, ["journalInfo", {}], ["volume", ""]),
          issue: chain(r, ["journalInfo", {}], ["issue", ""]),
          pages: pget(r, "pageInfo", ""),
          dates: { published: or(pget(r, "firstPublicationDate"), pget(r, "pubYear")) },
          authors: chain(r, ["authorList", {}], ["author", []]),
        },
      });
    });
  }
  if (provider === "biorxiv" || provider === "medrxiv") {
    if (!same(item(item(item(p, "messages"), 0), "status"), "ok")) throw new ReviewError("Preprint service returned an error");
    return iterate(head(item(p, "collection"), 5)).map(r => {
      const g = (k: string) => pget(r, k);
      const rid = or(g("doi"), g("preprint_doi")), title = or(g("title"), g("preprint_title"));
      const authors = strOf(or(g("authors"), g("preprint_authors"), ""), "split").split(";");
      const year = or(g("date"), g("preprint_date")), abstract = or(g("abstract"), g("preprint_abstract"));
      return candidate(provider, rid, title, authors, year, abstract, {
        doi: doi(or(g("doi"), g("preprint_doi"))),
        publicationType: "preprint",
        version: g("version"),
        publicationLink: or(g("published"), g("published_doi")),
        bibliography: {
          dates: { posted: or(g("date"), g("preprint_date")) },
          journal: [],
          relations: { publishedDoi: or(g("published"), g("published_doi")) },
        },
      });
    });
  }
  throw new ReviewError("Unknown scholarly metadata provider");
}

const PMCID = compile("PMC[0-9]+");
/** Europe PMC's full text before PMC's, as the Python core planned: only the tests that replay its recorded answers set it. */
let pythonOrder = false;
export function setPythonSourceOrder(on: boolean): void { pythonOrder = on; }
export function sourcePlan(c: unknown): Obj[] {
  const result: Obj[] = [];
  if (truthy(pget(c, "doi")) && !truthy(pget(c, "pmcid")) && !truthy(pget(c, "needsMetadata"))) {
    result.push({ provider: "europepmc", kind: "source-metadata",
      url: EUROPEPMC + "?" + urlencode([["query", 'DOI:"' + doi(item(c, "doi")) + '"'], ["format", "json"], ["resultType", "core"], ["pageSize", 5]]) });
  }
  if (truthy(pget(c, "pmid")) && truthy(pget(c, "needsMetadata"))) {
    result.push({ provider: "pubmed", kind: "pubmed-record",
      url: "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?" + urlencode([["db", "pubmed"], ["id", item(c, "pmid")], ["retmode", "xml"]]) });
  }
  if (PMCID.fullmatch(subject(pget(c, "pmcid", "")))) {
    // PMC first: in the live runs NCBI's efetch served open-access text that Europe PMC's
    // fullTextXML answered with HTTP 500; Europe PMC stays the next path.
    const pmc = { provider: "pmc", kind: "fulltext",
      url: "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?" + urlencode([["db", "pmc"], ["id", item(c, "pmcid")], ["retmode", "xml"]]) };
    const europepmc = { provider: "europepmc", kind: "fulltext", url: "https://www.ebi.ac.uk/europepmc/webservices/rest/" + item(c, "pmcid") + "/fullTextXML" };
    result.push(...(pythonOrder ? [europepmc, pmc] : [pmc, europepmc]));
  }
  if (truthy(pget(c, "doi"))) {
    result.push({ provider: "unpaywall", kind: "locations", url: "https://api.unpaywall.org/v2/" + quote(doi(item(c, "doi")), "") });
  }
  for (const req of result) {
    req.candidateId = item(c, "id");
    req.key = hashOf(req);
  }
  return result;
}

const spaced = (e: Element) => strip(itertext(e).join(" "));

export function sourceResult(req: unknown, body: unknown, c: unknown): Obj {
  const kind = item(req, "kind");
  if (same(kind, "source-metadata")) {
    const rows = normalize("europepmc", body).filter(v => doi(pget(v, "doi")) === doi(item(c, "doi")));
    if (rows.length !== 1) return { warnings: ["동일 DOI의 추가 원문 메타데이터를 하나로 확인하지 못했습니다."] };
    const row = rows[0];
    const merged: Obj = { ...(c as Obj) };
    merged.pmcid = pget(row, "pmcid", "");
    merged.pmid = pget(row, "pmid", "");
    merged.abstract = or(pget(c, "abstract"), pget(row, "abstract"));
    return { candidate: merged };
  }
  if (same(kind, "locations")) {
    const p = loads(body);
    if (doi(item(p, "doi")) !== doi(item(c, "doi"))) throw new ReviewError("OA locator returned another DOI");
    return {
      locations: iterate(head(item(p, "oa_locations"), 20)).map(r => ({
        url: or(pget(r, "url_for_pdf"), pget(r, "url")),
        version: pget(r, "version"),
        license: pget(r, "license"),
        // The server never fetches these; the user may download one and attach it.
        access: "external_location_not_fetched",
      })),
      isOA: item(p, "is_oa"),
    };
  }
  const root = xml(body);
  if (same(kind, "pubmed-record")) {
    const a = find(root, "PubmedArticle");
    if (a === null || !same(findtext(a, "MedlineCitation/PMID"), item(c, "pmid"))) throw new ReviewError("PubMed returned another article");
    const updated: Obj = { ...(c as Obj) };
    const ids = findall(a, "PubmedData/ArticleIdList/ArticleId");
    const title = itertext(present(find(a, "MedlineCitation/Article/ArticleTitle"), "itertext")).join("");
    const abstract = findall(a, ".//AbstractText").map(n => itertext(n).join("")).join("\n");
    const doiFound = ids.find(n => n.get("IdType") === "doi"), pmcFound = ids.find(n => n.get("IdType") === "pmc");
    const doiOf = doi(doiFound ? doiFound.text : "");
    const pmcid = pmcFound ? pmcFound.text : "";
    const authors = findall(a, ".//Author").map(n => or(findtext(n, "CollectiveName"), [findtext(n, "ForeName"), findtext(n, "LastName")].filter(truthy).join(" ")));
    const list = find(a, ".//AuthorList"), complete = list?.get("CompleteYN");
    const year = or(findtext(a, ".//PubDate/Year"), "");
    const dates: Obj = { "pubmed-publication": or(findtext(a, ".//PubDate/Year"), "") };
    for (const n of findall(a, ".//ArticleDate")) dates["pubmed-" + (n.get("DateType") ?? "article")] = ["Year", "Month", "Day"].map(k => or(findtext(n, k), "")).join("-");
    Object.assign(updated, {
      title,
      abstract,
      doi: doiOf,
      pmcid,
      authors,
      authorsTruncated: list !== null && (complete === "Y" || complete === "N") ? complete === "N" : null,
      year,
      bibliography: {
        journal: [or(findtext(a, ".//Journal/Title"), "")],
        journalAbbreviations: [or(findtext(a, ".//Journal/ISOAbbreviation"), "")],
        volume: or(findtext(a, ".//JournalIssue/Volume"), ""),
        issue: or(findtext(a, ".//JournalIssue/Issue"), ""),
        pages: or(findtext(a, ".//Pagination/MedlinePgn"), ""),
        articleNumber: or(findtext(a, ".//ELocationID[@EIdType='pii']"), ""),
        dates,
      },
      needsMetadata: false,
    });
    return { candidate: updated };
  }
  const a = root.tag === "article" ? root : find(root, "article");
  const meta = a !== null ? find(a, "front/article-meta") : null;
  if (meta === null || !findall(meta, "article-id").filter(n => n.get("pub-id-type") === "doi").map(n => doi(n.text)).includes(doi(pget(c, "doi")))) {
    throw new ReviewError("Full text has no matching article DOI in its front matter");
  }
  const article = a!;
  const blocks: Obj[] = findall(article, "body//p").map((n, i) => ({ id: "p" + (i + 1), locator: "JATS/body/paragraph:" + (i + 1), text: itertext(n).join("") }));
  // Preserve tables, captions and supplementary notices as separately addressable
  // source blocks. Paragraph-only extraction cannot verify a table-based citation.
  const extra: [string, Element][] = [
    ...findall(article, ".//table-wrap").map(n => ["table", n] as [string, Element]),
    ...findall(article, ".//fig").map(n => ["figure", n] as [string, Element]),
    ...findall(article, ".//supplementary-material").map(n => ["supplement", n] as [string, Element]),
  ];
  const cells = (row: Element) => row.children.map(spaced).join(" | ");
  for (const [kind, node] of extra) {
    const parts: string[] = [];
    for (const child of node.iter()) {
      if (["label", "title", "p", "tr"].includes(child.tag)) {
        const value = child.tag === "tr" ? cells(child) : spaced(child);
        if (value && !parts.includes(value)) parts.push(value);
      }
    }
    const text = parts.join("\n") || spaced(node);
    if (!text) continue;
    blocks.push({
      id: kind + (blocks.length + 1),
      locator: "JATS/" + kind + ":" + (node.get("id") || String(blocks.length + 1)),
      kind,
      text,
      externalContentUnverified: findall(node, ".//graphic").length > 0 || kind === "supplement",
    });
    if (kind === "table") {
      const label = parts.slice(0, 2).join(" ");
      const rows = findall(node, ".//tr"), headed = findall(node, ".//thead/tr");
      const headers = rows.filter(row => headed.includes(row) || findall(row, "th").length > 0).map(cells);
      const notes = findall(node, ".//table-wrap-foot").map(spaced);
      rows.forEach((row, i) => {
        blocks.push({
          id: "table-row-" + (blocks.length + 1),
          locator: "JATS/table:" + (node.get("id") || "unknown") + "/row:" + (i + 1),
          kind: "table_row",
          text: [label, ...headers, cells(row), ...notes].join("\n"),
        });
      });
    }
  }
  if (!blocks.length) throw new ReviewError("No full-text body paragraphs or table text");
  const front = find(article, "front");
  if (front !== null) {
    const text = spaced(front);
    if (text) blocks.push({ id: "front", locator: "JATS/front", kind: "frontmatter", text });
  }
  const articleTitle = find(meta, "title-group/article-title");
  return {
    blocks,
    kind: "fulltext",
    bibliographicFront: {
      title: articleTitle !== null ? itertext(articleTitle).join(" ") : "",
      dates: findall(meta, "pub-date").map(n => ({ kind: or(n.get("pub-type") ?? null, n.get("publication-format") ?? null), text: itertext(n).join(" ") })),
    },
    versionUnverified: articleTitle === null || norm(itertext(articleTitle).join(" ")) !== norm(item(c, "title")),
    warnings: ["XML의 본문·표·캡션 텍스트를 보존합니다. 이미지와 외부 부록 파일은 미검증입니다."],
  };
}

// ---------------------------------------------------------------------------------------------
// The transport: one GET, no redirect, httpx's limits, spaced per provider group.

export type Fetch = typeof fetch;
/**
 * The clock execute waits by: `now` in seconds (Python's time.monotonic), `sleep` (time.sleep),
 * and `timer`, which calls `fire` after `seconds` unless the returned function cancels it.
 */
export type Clock = { now: () => number; sleep: (seconds: number) => Promise<void>; timer: (seconds: number, fire: () => void) => () => void };

const networkFetch: Fetch = (...args) => globalThis.fetch(...args);
// A monotonic count of seconds that, like time.monotonic(), is already far past every interval.
const systemClock: Clock = {
  now: () => (performance.timeOrigin + performance.now()) / 1000,
  sleep: seconds => new Promise(resolve => setTimeout(resolve, seconds * 1000)),
  timer: (seconds, fire) => { const t = setTimeout(fire, seconds * 1000); return () => clearTimeout(t); },
};
let scholarlyFetch: Fetch = networkFetch;
let clock: Clock = systemClock;
let environment: Record<string, string | undefined> = process.env;
/** _last: when each provider group was last asked, by the clock. */
let last = new Map<unknown, number>();
/** Python's sidecar answered one call at a time, so one request ran at a time; so here. */
let queue: Promise<unknown> = Promise.resolve();

/** The fetch execute uses (null: the network). */
export function setScholarlyFetch(f: Fetch | null): void { scholarlyFetch = f ?? networkFetch; }
/** The clock execute uses (null: the system's); the record of past requests starts as `lastAsked`. */
export function setScholarlyClock(c: Clock | null, lastAsked: Record<string, number> = {}): void { clock = c ?? systemClock; last = new Map(Object.entries(lastAsked)); }
/** When each provider group was last asked (Python's _last), for tests. */
export const scholarlyLast = (): Record<string, number> => Object.fromEntries(last) as Record<string, number>;
/**
 * The environment execute reads UNPAYWALL_EMAIL and OPENALEX_API_KEY from (null: process.env). With
 * `saved`, the app's: the reviewer's saved Unpaywall email (scholarly-settings.ts) under that env's
 * data home stands in when UNPAYWALL_EMAIL is unset. Tests pass a bare env and never read it.
 */
export function setScholarlyEnv(env: Record<string, string | undefined> | null, saved = false): void { environment = env ?? process.env; readSaved = saved; }
let readSaved = false;

/** Only plans revalidated by reference_agent reach this transport. No model-controlled URL. */
export function execute(req: unknown): Promise<Obj> {
  const run = queue.then(() => send(req));
  queue = run.catch(() => undefined);
  return run;
}

/** urlsplit's scheme, as httpx reads it. */
const schemeOf = (url: string) => /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(url)?.[1].toLowerCase() ?? "";

/** The httpx exception a failed fetch stands for, by Node's and undici's error codes. */
function transportName(e: unknown, timedOut: boolean, reading: boolean): string {
  if (timedOut) return "ReadTimeout";
  const cause = (e as { cause?: { code?: string } })?.cause?.code ?? (e as { code?: string })?.code ?? "";
  if (cause === "UND_ERR_CONNECT_TIMEOUT" || cause === "ETIMEDOUT") return "ConnectTimeout";
  if (cause === "UND_ERR_HEADERS_TIMEOUT" || cause === "UND_ERR_BODY_TIMEOUT") return "ReadTimeout";
  return reading ? "ReadError" : "ConnectError";
}

async function send(req: unknown): Promise<Obj> {
  const provider = item(req, "provider");
  const group = provider === "pubmed" || provider === "pmc" ? "ncbi" : provider;
  const interval = group === "arxiv" ? 3.1 : 0.4;
  if (group !== null && typeof group === "object") throw new PyError("TypeError", `unhashable type: '${typeName(group)}'`);
  const slot = typeof group === "boolean" ? Number(group) : group;
  await clock.sleep(Math.max(0, interval - (clock.now() - (last.get(slot) ?? 0))));
  last.set(slot, clock.now());
  const headers: Record<string, string> = {
    Accept: "application/json, application/atom+xml, application/xml",
    "User-Agent": "article-review/0.1",
  };
  let params: [string, string][] | null = null;
  if (provider === "unpaywall") {
    const email = readSaved ? unpaywallEmail(environment) : environment.UNPAYWALL_EMAIL;
    if (!email) return { outcome: "configuration_required", error: "Unpaywall contact email is not configured", body: "" };
    params = [["email", email]];
  }
  if (provider === "openalex" && environment.OPENALEX_API_KEY) headers.Authorization = "Bearer " + environment.OPENALEX_API_KEY;
  let url = item(req, "url");
  if (typeof url !== "string") throw new PyError("TypeError", `Invalid type for url.  Expected str or httpx.URL, got ${typeName(url) === "NoneType" ? "<class 'NoneType'>" : `<class '${typeName(url)}'>`}: ${repr(url)}`);
  // httpx merges params into the URL's query.
  if (params) url += (url.includes("?") ? "&" : "?") + urlencode(params);
  const chunks: Uint8Array[] = [];
  let size = 0;
  const raw = () => Buffer.concat(chunks);
  const failed = (name: string) => ({ outcome: "transport_error", error: name, body: decodeBody(raw()) });
  if (!["http", "https"].includes(schemeOf(url))) return failed("UnsupportedProtocol");
  try { new URL(url); } catch { throw new PyError("InvalidURL", `Invalid URL ${repr(url)}`); }
  const controller = new AbortController();
  let timedOut = false;
  const expire = () => { timedOut = true; controller.abort(); };
  let response: Response;
  let cancel = clock.timer(TIMEOUT_SECONDS, expire);
  try {
    response = await scholarlyFetch(url, { method: "GET", headers, redirect: "manual", signal: controller.signal });
  } catch (e) {
    cancel();
    return failed(transportName(e, timedOut, false));
  }
  cancel();
  const status = response.status;
  const reader = response.body?.getReader();
  try {
    if (reader) for (;;) {
      cancel = clock.timer(TIMEOUT_SECONDS, expire);
      let next: { done: boolean; value?: Uint8Array };
      try { next = await reader.read(); } finally { cancel(); }
      if (next.done || !next.value) break;
      chunks.push(next.value);
      size += next.value.length;
      if (size > MAX_BYTES) throw new ReviewError("Scholarly response exceeds byte limit");
    }
  } catch (e) {
    void reader?.cancel().catch(() => undefined);
    controller.abort();
    // Exception URLs can contain contact parameters. Persist only a type, not the URL/message.
    return failed(e instanceof ReviewError ? "ReviewError" : transportName(e, timedOut, true));
  }
  const outcome = status >= 200 && status < 300 ? "complete" : status === 429 ? "rate_limited" : status === 401 || status === 403 ? "access_denied"
    : status >= 300 && status < 400 ? "redirect_not_followed" : "http_error";
  const bytes = raw();
  return { outcome, status, contentType: response.headers.get("content-type"), body: decodeBody(bytes), sha256: createHash("sha256").update(bytes).digest("hex") };
}

/** bytes.decode("utf-8", errors="replace"): a byte order mark is kept, as Python keeps it. */
export const decodeBody = (bytes: Uint8Array): string => new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);

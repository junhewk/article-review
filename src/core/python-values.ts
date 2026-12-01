/**
 * Python's operations on JSON values where JavaScript's differ observably, shared by the ported
 * core modules: truthiness, ==, d[k] and d.get, what `for` visits, `in`, hashing and sets,
 * sorted(), and whether str.encode() can write a string.
 */
import { cpCompare } from "./compat/text.ts";

type Obj = Record<string, any>;

export const isDict = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);

/** A deep copy that shares nothing, as JSON decoding gives (structuredClone keeps an object shared twice). */
export const fresh = (v: any): any => Array.isArray(v) ? v.map(fresh) : isDict(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fresh(x)])) : v;

/** Python's truthiness for JSON values: None, False, 0, "", [] and {} are false. */
export function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === "") return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === "object") return Object.keys(v as object).length > 0;
  return true;
}

/** Python's == for JSON values (True == 1, dicts by keys and values regardless of order). */
export function same(a: unknown, b: unknown): boolean {
  if (a === undefined) a = null;
  if (b === undefined) b = null;
  if (typeof a === "boolean" && typeof b === "number" || typeof a === "number" && typeof b === "boolean") return Number(a) === Number(b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => same(x, (b as unknown[])[i]));
  const ka = Object.keys(a as object), kb = Object.keys(b as object);
  return ka.length === kb.length && ka.every(k => Object.hasOwn(b as object, k) && same((a as Obj)[k], (b as Obj)[k]));
}

/** d[k]: a missing key is an error, as Python's KeyError (not a ReviewError). */
export function need(d: Obj, k: string): any {
  if (!d || typeof d !== "object" || !Object.hasOwn(d, k)) throw new Error(`KeyError: '${k}'`);
  return d[k];
}

/** d.get(k, fallback): a present key keeps its value, even null. */
export const get = (d: Obj, k: string, fallback: unknown = null): any => Object.hasOwn(d, k) ? d[k] : fallback;

/** Python's iteration over a JSON value: a list's items, a str's code points, a dict's keys. */
export function iter(v: unknown): any[] {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") return [...v];
  if (isDict(v)) return Object.keys(v);
  throw new TypeError(`'${v === null || v === undefined ? "NoneType" : typeof v}' object is not iterable`);
}

/** A dict or set key as Python hashes it: True is 1, a list or dict is unhashable. */
export function key(v: unknown): unknown {
  if (v !== null && typeof v === "object") throw new TypeError(`unhashable type: '${Array.isArray(v) ? "list" : "dict"}'`);
  return typeof v === "boolean" ? Number(v) : v;
}

/** set(values), or set.update(values) on `into`: members by key, the first one kept. */
export function pySet(values: unknown[], into = new Map<unknown, unknown>()): Map<unknown, unknown> {
  for (const v of values) if (!into.has(key(v))) into.set(key(v), v);
  return into;
}

/** Python's sorted() on JSON scalars: strings by code point, numbers by value, else TypeError. */
export function pySorted(values: unknown[]): unknown[] {
  const rank = (v: unknown) => typeof v === "string" ? "str" : typeof v === "number" || typeof v === "boolean" ? "num" : "other";
  return [...values].sort((a, b) => {
    const ra = rank(a), rb = rank(b);
    if (ra !== rb || ra === "other") throw new TypeError("'<' not supported between instances");
    return ra === "str" ? cpCompare(a as string, b as string) : Number(a) - Number(b);
  });
}

/** Python's d.get(k, fallback) on a value that must be a dict. */
export function dget(d: unknown, k: string, fallback: unknown = null): any {
  if (!isDict(d)) throw new TypeError(`'${Array.isArray(d) ? "list" : d === null || d === undefined ? "NoneType" : typeof d}' object has no attribute 'get'`);
  return get(d, k, fallback);
}


export const reversed = (v: unknown): any[] => [...iter(v)].reverse();

/** A dict key or set member must be hashable: no list or dict. */
export function hashable(v: unknown): void {
  if (v !== null && typeof v === "object") throw new TypeError("TypeError: unhashable type");
}

const high = (c: number) => c >= 0xd800 && c <= 0xdbff, low = (c: number) => c >= 0xdc00 && c <= 0xdfff;
/** A pair's halves at u - 1 and u: an offset inside one code point. */
const splits = (s: string, u: number) => u > 0 && u < s.length && high(s.charCodeAt(u - 1)) && low(s.charCodeAt(u));

/**
 * `sub in s` by code point: a lone surrogate never matches half of a pair (String.includes
 * would find "\ud835" in "𝒜").
 */
export function substring(s: string, sub: string): boolean {
  for (let at = s.indexOf(sub); at >= 0; at = s.indexOf(sub, at + 1)) {
    if (!splits(s, at) && !splits(s, at + sub.length)) return true;
  }
  return false;
}

/** Python's `needle in hay` for JSON values. */
export function contains(hay: unknown, needle: unknown): boolean {
  if (typeof hay === "string") {
    if (typeof needle !== "string") throw new TypeError("TypeError: 'in <string>' requires string as left operand");
    return substring(hay, needle);
  }
  if (Array.isArray(hay)) return hay.some(x => same(x, needle));
  if (isDict(hay)) { hashable(needle); return typeof needle === "string" && Object.hasOwn(hay, needle); }
  throw new TypeError("TypeError: argument is not iterable");
}

/** d.get(k) with a key from data: a JSON dict has only string keys. */
export function lookup(d: unknown, k: unknown): unknown {
  if (!isDict(d)) throw new TypeError("AttributeError: object has no attribute 'get'");
  hashable(k);
  return typeof k === "string" && Object.hasOwn(d, k) ? d[k] : null;
}

/** next((x for x in rows if test(x)), None) */
export function find(rows: any[], test: (x: any) => boolean): any {
  for (const x of rows) if (test(x)) return x;
  return null;
}

/** Whether str.encode() can write s: no lone surrogate (Node's UTF-8 would write U+FFFD). */
export function wellFormed(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (high(c) && i + 1 < s.length && low(s.charCodeAt(i + 1))) i++;
    else if (high(c) || low(c)) return false;
  }
  return true;
}

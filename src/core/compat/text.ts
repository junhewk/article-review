/**
 * Python's str rules for the TypeScript core. JavaScript strings index UTF-16 units and use the
 * engine's Unicode; Python indexes code points and the core runs on Python's Unicode tables
 * (unicode.ts). Offsets that leave the core (saved spans, quotes' positions, tool results) are
 * code points; offsets used only inside one function may stay UTF-16.
 */
import { ALNUM, CASEFOLD, DECIMAL, DIGIT, SPACE } from "./unicode.ts";
import { pyRepr } from "./repr.ts";

/** Whether code point c lies in a flattened [start, end, ...] range table. */
export function inRanges(table: readonly number[], c: number): boolean {
  let lo = 0, hi = table.length / 2 - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (c < table[mid * 2]) hi = mid - 1;
    else if (c > table[mid * 2 + 1]) lo = mid + 1;
    else return true;
  }
  return false;
}

const every = (table: readonly number[]) => (s: string) => {
  if (!s) return false;
  for (const ch of s) if (!inRanges(table, ch.codePointAt(0)!)) return false;
  return true;
};
export const isspace = every(SPACE), isdecimal = every(DECIMAL), isdigit = every(DIGIT), isalnum = every(ALNUM);

export function casefold(s: string): string {
  let out = "";
  for (const ch of s) out += CASEFOLD[ch.codePointAt(0)!] ?? ch;
  return out;
}

/** len(s). */
export function cpLength(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c < 0xd800 || c > 0xdbff || i + 1 >= s.length) n++; else { const d = s.charCodeAt(i + 1); n++; if (d >= 0xdc00 && d <= 0xdfff) i++; } }
  return n;
}

/** The UTF-16 offset of code point offset cp (clamped to the string). */
export function utf16Offset(s: string, cp: number): number {
  let i = 0;
  for (let n = 0; n < cp && i < s.length; n++) {
    const c = s.charCodeAt(i);
    i += c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && s.charCodeAt(i + 1) >= 0xdc00 && s.charCodeAt(i + 1) <= 0xdfff ? 2 : 1;
  }
  return i;
}

/** The code point offset of UTF-16 offset u. */
export function cpOffset(s: string, u: number): number { return cpLength(s.slice(0, u)); }

/** s[start:end] with Python's negative indices and clamping, by code point. */
export function cpSlice(s: string, start?: number | null, end?: number | null): string {
  const n = start != null && start < 0 || end != null && end < 0 ? cpLength(s) : 0;
  const norm = (v: number | null | undefined, fallback: number) => v == null ? fallback : v < 0 ? Math.max(0, n + v) : v;
  const a = norm(start, 0), b = end == null ? Infinity : norm(end, 0);
  if (b <= a) return "";
  const from = utf16Offset(s, a);
  return b === Infinity ? s.slice(from) : s.slice(from, from + utf16Offset(s.slice(from), b - a));
}

const high = (c: number) => c >= 0xd800 && c <= 0xdbff, low = (c: number) => c >= 0xdc00 && c <= 0xdfff;
/** Whether UTF-16 offset i falls between the halves of a surrogate pair. */
export const splitsPair = (s: string, i: number) => i > 0 && i < s.length && high(s.charCodeAt(i - 1)) && low(s.charCodeAt(i));

/** s.find(sub, start) by code point; -1 when absent. A match never begins or ends inside a pair. */
export function cpFind(s: string, sub: string, start = 0): number {
  for (let at = s.indexOf(sub, utf16Offset(s, start)); at >= 0; at = s.indexOf(sub, at + 1))
    if (!splitsPair(s, at) && !splitsPair(s, at + sub.length)) return cpOffset(s, at);
  return -1;
}

const stripSet = (chars: string | null | undefined) => chars == null ? (ch: string) => isspace(ch) : (ch: string) => chars.includes(ch);

/** s.strip(chars), s.lstrip(chars), s.rstrip(chars): Python whitespace when chars is omitted. */
export function strip(s: string, chars?: string | null): string { return rstrip(lstrip(s, chars), chars); }
export function lstrip(s: string, chars?: string | null): string {
  const drop = stripSet(chars), cps = Array.from(s);
  let i = 0; while (i < cps.length && drop(cps[i])) i++;
  return cps.slice(i).join("");
}
export function rstrip(s: string, chars?: string | null): string {
  const drop = stripSet(chars), cps = Array.from(s);
  let j = cps.length; while (j > 0 && drop(cps[j - 1])) j--;
  return cps.slice(0, j).join("");
}

/** s.split() with no separator: runs of Python whitespace, no empty parts. */
export function splitWhitespace(s: string): string[] {
  const parts: string[] = []; let current = "";
  for (const ch of s) { if (isspace(ch)) { if (current) parts.push(current); current = ""; } else current += ch; }
  if (current) parts.push(current);
  return parts;
}

/** Python's str comparison: by code point (JavaScript's < compares UTF-16 units). */
export function cpCompare(a: string, b: string): number {
  const x = Array.from(a), y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!;
    if (d) return d;
  }
  return x.length - y.length;
}

/** str(value) for the JSON values the core meets: a str as it is, anything else as repr writes it. */
export function pyStr(value: unknown): string {
  return typeof value === "string" ? value : pyRepr(value);
}

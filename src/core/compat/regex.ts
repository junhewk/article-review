/**
 * Python's `re` on the JavaScript engine. A Python pattern is translated to a `u` RegExp whose
 * \w, \d, \s and \b are Python's (from unicode.ts, not the engine's ASCII classes), whose `.` stops
 * only at \n, and whose `$` also matches before a final \n; iteration follows Python's rule that
 * an empty match may not end where the previous match ended (findall, finditer, sub, split).
 *
 * Positions are UTF-16 offsets, consistent with JavaScript string slicing; convert with text.ts
 * where an offset leaves the core. Supported syntax is what the core uses plus Python's other
 * common forms; anything else (octal escapes, \N{...}, local inline flags, negated classes such
 * as \W inside [...]) is refused rather than translated loosely.
 */
import { DECIMAL, SPACE, WORD } from "./unicode.ts";

export const I = 2, M = 8, S = 16;

const hex = (c: number) => `\\u{${c.toString(16)}}`;
const body = (table: readonly number[]) => {
  let out = "";
  for (let i = 0; i < table.length; i += 2) out += table[i] === table[i + 1] ? hex(table[i]) : `${hex(table[i])}-${hex(table[i + 1])}`;
  return out;
};
const W = body(WORD), D = body(DECIMAL), SP = body(SPACE);
const CLASSES: Record<string, string> = { w: `[${W}]`, W: `[^${W}]`, d: `[${D}]`, D: `[^${D}]`, s: `[${SP}]`, S: `[^${SP}]` };
const INSIDE: Record<string, string> = { w: W, d: D, s: SP };
// As in sre, neither \b nor \B matches anywhere in an empty string.
const NONEMPTY = "(?:(?<=[\\s\\S])|(?=[\\s\\S]))";
const BOUNDARY = `${NONEMPTY}(?:(?<=[${W}])(?![${W}])|(?<![${W}])(?=[${W}]))`;
const NOT_BOUNDARY = `${NONEMPTY}(?:(?<=[${W}])(?=[${W}])|(?<![${W}])(?![${W}]))`;
const SYNTAX = "^$\\.*+?()[]{}|/";
const SIMPLE: Record<string, string> = { n: "\\n", t: "\\t", r: "\\r", f: "\\f", v: "\\v", a: "\\x07", "0": "\\x00" };

export class PatternError extends Error {}

const splitsPair = (s: string, i: number) => i > 0 && i < s.length
  && s.charCodeAt(i - 1) >= 0xd800 && s.charCodeAt(i - 1) <= 0xdbff && s.charCodeAt(i) >= 0xdc00 && s.charCodeAt(i) <= 0xdfff;

/** Translate a Python pattern; returns the JavaScript source and the flags the pattern set itself. */
export function translate(pattern: string, flags = 0): { source: string; flags: number } {
  let out = "", i = 0, inClass = false;
  const lead = /^\(\?([aiLmsux]+)\)/.exec(pattern);
  if (lead) {
    for (const f of lead[1]) {
      if (f === "i") flags |= I; else if (f === "m") flags |= M; else if (f === "s") flags |= S;
      else if (f !== "u") throw new PatternError(`unsupported inline flag ${f}`);
    }
    i = lead[0].length;
  }
  const escape = (ch: string, klass: boolean) => {
    const n = pattern[i + 1];
    if (n === undefined) throw new PatternError("bad escape (end of pattern)");
    if (n in CLASSES) {
      if (!klass) return [CLASSES[n], 2] as const;
      if (n in INSIDE) return [INSIDE[n], 2] as const;
      throw new PatternError(`\\${n} inside a character class is not supported`);
    }
    if (n === "b") return [klass ? "\\x08" : BOUNDARY, 2] as const;
    if (n === "B" && !klass) return [NOT_BOUNDARY, 2] as const;
    if (n === "A" && !klass) return ["(?<![\\s\\S])", 2] as const;
    if (n === "Z" && !klass) return ["(?![\\s\\S])", 2] as const;
    if (n in SIMPLE && !(n === "0" && /[0-7]/.test(pattern[i + 2] ?? ""))) return [SIMPLE[n], 2] as const;
    if (n === "x" && /^[0-9a-fA-F]{2}$/.test(pattern.slice(i + 2, i + 4))) return [`\\x${pattern.slice(i + 2, i + 4)}`, 4] as const;
    if (n === "u" && /^[0-9a-fA-F]{4}$/.test(pattern.slice(i + 2, i + 6))) return [`\\u${pattern.slice(i + 2, i + 6)}`, 6] as const;
    if (n === "U" && /^[0-9a-fA-F]{8}$/.test(pattern.slice(i + 2, i + 10))) return [hex(parseInt(pattern.slice(i + 2, i + 10), 16)), 10] as const;
    if (/[1-9]/.test(n) && !klass) { const ref = /^[1-9][0-9]?/.exec(pattern.slice(i + 1))![0]; return [`\\${ref}`, 1 + ref.length] as const; }
    if (/[A-Za-z0-9]/.test(n)) throw new PatternError(`unsupported escape \\${n}`);
    // Python allows escaping any other character; the u flag allows only syntax characters.
    return [SYNTAX.includes(n) || (klass && n === "-") ? `\\${n}` : n, 2] as const;
  };
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === "\\") { const [text, width] = escape(ch, inClass); out += text; i += width; continue; }
    if (inClass) {
      if (ch === "]") inClass = false;
      out += ch === "[" ? "\\[" : ch; i++; continue;
    }
    if (ch === "[") {
      inClass = true; out += "["; i++;
      if (pattern[i] === "^") { out += "^"; i++; }
      if (pattern[i] === "]") { out += "\\]"; i++; } // Python reads a leading ] as a literal.
      continue;
    }
    if (ch === ".") { out += flags & S ? "[\\s\\S]" : "[^\\n]"; i++; continue; }
    if (ch === "^") { out += flags & M ? "(?:(?<![\\s\\S])|(?<=\\n))" : "(?<![\\s\\S])"; i++; continue; }
    if (ch === "$") { out += flags & M ? "(?=\\n|(?![\\s\\S]))" : "(?=\\n?(?![\\s\\S]))"; i++; continue; }
    if (ch === "(" && pattern[i + 1] === "?") {
      const rest = pattern.slice(i);
      const named = /^\(\?P<([A-Za-z_][A-Za-z0-9_]*)>/.exec(rest), back = /^\(\?P=([A-Za-z_][A-Za-z0-9_]*)\)/.exec(rest);
      if (named) { out += `(?<${named[1]}>`; i += named[0].length; continue; }
      if (back) { out += `\\k<${back[1]}>`; i += back[0].length; continue; }
      if (rest.startsWith("(?#")) { const end = pattern.indexOf(")", i); if (end < 0) throw new PatternError("unterminated comment"); i = end + 1; continue; }
      if (!/^\(\?(?::|=|!|<=|<!)/.test(rest)) throw new PatternError(`unsupported group ${rest.slice(0, 4)}`);
      out += "(?"; i += 2; continue;
    }
    if (ch === "{") {
      const q = /^\{(\d*)(?:,(\d*))?\}/.exec(pattern.slice(i));
      if (q && (q[1] || q[2])) { out += q[2] === undefined ? `{${q[1]}}` : `{${q[1] || "0"},${q[2]}}`; i += q[0].length; continue; }
      out += "\\{"; i++; continue; // Not a quantifier: Python reads it literally.
    }
    if (ch === "}" || ch === "]") { out += `\\${ch}`; i++; continue; }
    out += ch; i++;
  }
  if (inClass) throw new PatternError("unterminated character set");
  return { source: out, flags };
}

export class Match {
  constructor(private readonly m: RegExpExecArray, readonly string: string) {}
  group(n: number | string = 0): string | null {
    const v = typeof n === "number" ? this.m[n] : this.m.groups?.[n];
    if (typeof n === "number" && (n < 0 || n >= this.m.length)) throw new PatternError("no such group");
    return v ?? null;
  }
  groups(fallback: string | null = null): (string | null)[] { return this.m.slice(1).map(v => v ?? fallback); }
  start(n = 0): number { return this.m.indices?.[n]?.[0] ?? -1; }
  end(n = 0): number { return this.m.indices?.[n]?.[1] ?? -1; }
  get length() { return this.m.length; }
}

export class Pattern {
  readonly source: string;
  readonly flags: number;
  private readonly any: RegExp;
  private readonly here: RegExp;
  private readonly whole: RegExp;
  constructor(readonly pattern: string, flags = 0) {
    const t = translate(pattern, flags);
    this.source = t.source; this.flags = t.flags;
    const f = "du" + (t.flags & I ? "i" : "");
    this.any = new RegExp(t.source, f + "g");
    this.here = new RegExp(t.source, f + "y");
    this.whole = new RegExp(`(?:${t.source})(?![\\s\\S])`, f + "y");
  }
  private at(re: RegExp, s: string, pos: number): Match | null {
    re.lastIndex = pos; let m = re.exec(s);
    // V8 can start a u-mode match that opens with a lookbehind between a surrogate pair's halves;
    // Python never splits a character, so such a match is skipped.
    while (m && re.global && splitsPair(s, m.index)) { re.lastIndex = m.index + 1; m = re.exec(s); }
    return m && !splitsPair(s, m.index) ? new Match(m, s) : null;
  }
  search(s: string, pos = 0): Match | null { return this.at(this.any, s, pos); }
  match(s: string, pos = 0): Match | null { return this.at(this.here, s, pos); }
  fullmatch(s: string): Match | null { return this.at(this.whole, s, 0); }
  /** Python's scan: after an empty match, the next match may not be empty at the same place. */
  *finditer(s: string): Generator<Match> {
    let start = 0, mustAdvance = false;
    while (start <= s.length) {
      let m = this.search(s, start);
      if (m && mustAdvance && m.start() === start && m.end() === start) {
        const next = start + (s.codePointAt(start)! > 0xffff ? 2 : 1);
        m = next <= s.length ? this.search(s, next) : null;
      }
      if (!m) return;
      yield m;
      mustAdvance = m.end() === m.start(); start = m.end();
    }
  }
  findall(s: string): (string | string[])[] {
    return [...this.finditer(s)].map(m => m.length === 1 ? m.group()! : m.length === 2 ? m.group(1) ?? "" : m.groups("") as string[]);
  }
  sub(repl: string | ((m: Match) => string), s: string, count = 0): string {
    const expand = typeof repl === "function" ? repl : template(repl);
    let out = "", last = 0, n = 0;
    for (const m of this.finditer(s)) {
      if (count && n >= count) break;
      out += s.slice(last, m.start()) + expand(m); last = m.end(); n++;
    }
    return out + s.slice(last);
  }
  split(s: string, maxsplit = 0): (string | null)[] {
    const out: (string | null)[] = []; let last = 0, n = 0;
    for (const m of this.finditer(s)) {
      if (maxsplit && n >= maxsplit) break;
      out.push(s.slice(last, m.start()), ...m.groups()); last = m.end(); n++;
    }
    out.push(s.slice(last));
    return out;
  }
}

/** A Python replacement template: \1, \g<1>, \g<name>, and its character escapes. */
function template(repl: string): (m: Match) => string {
  const parts: ({ text: string } | { group: number | string })[] = [];
  const simple: Record<string, string> = { n: "\n", t: "\t", r: "\r", f: "\f", v: "\v", a: "\x07", b: "\b", "\\": "\\" };
  let literal = "";
  for (let i = 0; i < repl.length; i++) {
    if (repl[i] !== "\\") { literal += repl[i]; continue; }
    const n = repl[i + 1];
    if (n === undefined) throw new PatternError("bad escape (end of template)");
    const g = n === "g" ? /^g<([^>]+)>/.exec(repl.slice(i + 1)) : null, d = /^[0-9]{1,2}/.exec(repl.slice(i + 1));
    if (n === "g" && !g) throw new PatternError("missing group name");
    if (g || d) {
      const ref = g ? g[1] : d![0];
      parts.push({ text: literal }, { group: /^\d+$/.test(ref) ? Number(ref) : ref }); literal = "";
      i += (g ? g[0] : d![0]).length; continue;
    }
    if (n in simple) literal += simple[n];
    else if (/[A-Za-z]/.test(n)) throw new PatternError(`bad escape \\${n}`);
    else literal += "\\" + n;
    i++;
  }
  parts.push({ text: literal });
  return m => parts.map(p => "text" in p ? p.text : m.group(p.group) ?? "").join("");
}

const cache = new Map<string, Pattern>();
export function compile(pattern: string, flags = 0): Pattern {
  const key = `${flags}\u0000${pattern}`;
  let p = cache.get(key);
  if (!p) { p = new Pattern(pattern, flags); if (cache.size > 512) cache.clear(); cache.set(key, p); }
  return p;
}
export const search = (p: string, s: string, flags = 0) => compile(p, flags).search(s);
export const match = (p: string, s: string, flags = 0) => compile(p, flags).match(s);
export const fullmatch = (p: string, s: string, flags = 0) => compile(p, flags).fullmatch(s);
export const findall = (p: string, s: string, flags = 0) => compile(p, flags).findall(s);
export const finditer = (p: string, s: string, flags = 0) => compile(p, flags).finditer(s);
export const sub = (p: string, repl: string | ((m: Match) => string), s: string, count = 0, flags = 0) => compile(p, flags).sub(repl, s, count);
export const split = (p: string, s: string, maxsplit = 0, flags = 0) => compile(p, flags).split(s, maxsplit);

/** re.escape (Python 3.7+): only the characters special in a pattern. */
export function escape(s: string): string {
  return s.replace(/[()[\]{}?*+\-|^$\\.&~# \t\n\r\v\f]/g, ch => "\\" + ch);
}

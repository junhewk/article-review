/**
 * json.dumps as Python writes it, so hashes and ids made from JSON match the Python core's bytes:
 * ", " and ": " separators (",", ": " with an indent), keys sorted by code point, \u escapes in
 * lowercase hex, ensure_ascii escaping astral characters as surrogate pairs, floats in repr form.
 * JSON numbers do not keep 1 apart from 1.0, so whole numbers print as integers; the core's data
 * has no floats. A Map keeps its insertion order, which an object with index-like keys does not.
 */

import { createHash } from "node:crypto";

export type DumpOptions = { sortKeys?: boolean; ensureAscii?: boolean; indent?: number };

const SHORT: Record<string, string> = { '"': '\\"', "\\": "\\\\", "\n": "\\n", "\r": "\\r", "\t": "\\t", "\b": "\\b", "\f": "\\f" };
const hex4 = (n: number) => "\\u" + n.toString(16).padStart(4, "0");

export function quote(s: string, ensureAscii = true): string {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i], c = s.charCodeAt(i);
    if (SHORT[ch]) out += SHORT[ch];
    else if (c < 0x20 || (ensureAscii && c > 0x7e)) out += hex4(c);
    else out += ch;
  }
  return out + '"';
}

/** repr(float): shortest round-trip digits, fixed between 1e-4 and 1e16, else d.ddde±XX. */
export function floatRepr(x: number): string {
  if (Number.isNaN(x)) return "NaN";
  if (!Number.isFinite(x)) return x > 0 ? "Infinity" : "-Infinity";
  if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
  const [mantissa, e] = x.toExponential().split("e"), exp = Number(e);
  const sign = mantissa.startsWith("-") ? "-" : "", digits = mantissa.replace("-", "").replace(".", "");
  if (exp < -4 || exp >= 16) {
    const m = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    return `${sign}${m}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
  }
  if (exp < 0) return `${sign}0.${"0".repeat(-exp - 1)}${digits}`;
  const whole = digits.slice(0, exp + 1).padEnd(exp + 1, "0"), frac = digits.slice(exp + 1);
  return `${sign}${whole}.${frac || "0"}`;
}

const byCodePoint = (a: string, b: string) => {
  const x = Array.from(a), y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!;
    if (d) return d;
  }
  return x.length - y.length;
};

export function dumps(value: unknown, options: DumpOptions = {}): string {
  const { sortKeys = false, ensureAscii = true, indent } = options;
  const item = indent === undefined ? ", " : ",", colon = ": ";
  const write = (v: unknown, depth: number): string => {
    if (v === null) return "null";
    if (v === true) return "true";
    if (v === false) return "false";
    if (typeof v === "string") return quote(v, ensureAscii);
    if (typeof v === "number") return Number.isSafeInteger(v) ? String(v) : floatRepr(v);
    if (typeof v === "bigint") return v.toString();
    const open = indent === undefined ? "" : "\n" + " ".repeat(indent * (depth + 1));
    const close = indent === undefined ? "" : "\n" + " ".repeat(indent * depth);
    if (Array.isArray(v)) {
      if (!v.length) return "[]";
      return "[" + open + v.map(x => write(x === undefined ? null : x, depth + 1)).join(item + open) + close + "]";
    }
    if (typeof v === "object") {
      let entries = v instanceof Map ? [...v.entries()] : Object.entries(v as object);
      entries = entries.filter(([, x]) => x !== undefined);
      if (entries.some(([k]) => typeof k !== "string")) throw new TypeError("JSON object keys must be strings");
      if (sortKeys) entries.sort(([a], [b]) => byCodePoint(a, b));
      if (!entries.length) return "{}";
      return "{" + open + entries.map(([k, x]) => quote(k, ensureAscii) + colon + write(x, depth + 1)).join(item + open) + close + "}";
    }
    throw new TypeError(`Object of type ${typeof v} is not JSON serializable`);
  };
  return write(value, 0);
}

/** The core's content hash: sha256 of json.dumps(value, sort_keys=True, ensure_ascii=False). */
export function contentHash(value: unknown): string {
  const text = dumps(value, { sortKeys: true, ensureAscii: false });
  // Python's str.encode() refuses a lone surrogate; Node would hash it as U+FFFD.
  if (/[\ud800-\udfff]/u.test(text)) throw new Error("'utf-8' codec can't encode character: surrogates not allowed");
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Each font descriptor's /Descent by /FontName, read from a PDF's bytes. pdfminer places a
 * character's box with the descriptor's Descent (made negative, 0 when absent); pdf.js replaces it
 * with the embedded font's own hhea value for TrueType fonts, so the reader looks it up here.
 * Objects are read where they stand and inside compressed object streams; nothing is resolved
 * beyond that, so an indirect or unreadable value is simply not found (pdf.js's value is used).
 */
import { inflateSync } from "node:zlib";

type Value = number | string | boolean | null | { name: string } | { ref: string } | Value[] | Map<string, Value>;

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIM = new Set([...")(<>[]{}/%"].map(c => c.charCodeAt(0)));

/** A small reader for PDF values over a latin1 string (one character per byte). */
class Reader {
  constructor(readonly s: string, public i = 0) {}
  private skip() {
    const s = this.s;
    for (;;) {
      while (this.i < s.length && WS.has(s.charCodeAt(this.i))) this.i++;
      if (s[this.i] !== "%") return;
      while (this.i < s.length && s[this.i] !== "\n" && s[this.i] !== "\r") this.i++;
    }
  }
  private word(): string {
    const s = this.s, start = this.i;
    while (this.i < s.length && !WS.has(s.charCodeAt(this.i)) && !DELIM.has(s.charCodeAt(this.i))) this.i++;
    return s.slice(start, this.i);
  }
  /** One value; numbers followed by "G R" become references. Throws on anything malformed. */
  value(depth = 0): Value {
    if (depth > 64) throw new Error("too deep");
    this.skip();
    const s = this.s, c = s[this.i];
    if (c === undefined) throw new Error("end");
    if (c === "<" && s[this.i + 1] === "<") {
      this.i += 2;
      const dict = new Map<string, Value>();
      for (;;) {
        this.skip();
        if (s.startsWith(">>", this.i)) { this.i += 2; return dict; }
        const key = this.value(depth + 1);
        if (!key || typeof key !== "object" || !("name" in key)) throw new Error("bad key");
        dict.set(key.name, this.value(depth + 1));
      }
    }
    if (c === "[") {
      this.i++;
      const items: Value[] = [];
      for (;;) {
        this.skip();
        if (s[this.i] === "]") { this.i++; return items; }
        if (this.i >= s.length) throw new Error("end");
        items.push(this.value(depth + 1));
      }
    }
    if (c === "/") {
      this.i++;
      return { name: this.word().replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))) };
    }
    if (c === "(") {
      let nest = 0;
      for (; this.i < s.length; this.i++) {
        const ch = s[this.i];
        if (ch === "\\") { this.i++; continue; }
        if (ch === "(") nest++;
        else if (ch === ")" && --nest === 0) { this.i++; return ""; }
      }
      throw new Error("end");
    }
    if (c === "<") {
      const end = s.indexOf(">", this.i);
      if (end < 0) throw new Error("end");
      this.i = end + 1;
      return "";
    }
    const w = this.word();
    if (!w) throw new Error("unexpected delimiter");
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) {
      const save = this.i;
      if (/^\d+$/.test(w)) {
        this.skip();
        const g = this.word();
        if (/^\d+$/.test(g)) { this.skip(); if (this.word() === "R") return { ref: `${w} ${g}` }; }
        this.i = save;
      }
      return Number(w);
    }
    return w === "true" ? true : w === "false" ? false : w === "null" ? null : w;
  }
}

const nameOf = (v: Value | undefined) => v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Map) && "name" in v ? v.name : null;

/** FontName to Descent (null where descriptors with that name disagree or the value is not a number). */
export function descriptorDescents(bytes: Uint8Array): Map<string, number | null> {
  const found = new Map<string, number | null>();
  const record = (v: Value) => {
    if (!(v instanceof Map) || nameOf(v.get("Type")) !== "FontDescriptor") return;
    const font = nameOf(v.get("FontName"));
    if (font === null) return;
    const raw = v.get("Descent");
    const descent = raw === undefined ? 0 : typeof raw === "number" ? raw : null;
    found.set(font, found.has(font) && found.get(font) !== descent ? null : descent);
  };
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
  const objects = /(\d+)\s+(\d+)\s+obj\b/g;
  for (let m; (m = objects.exec(text));) {
    const r = new Reader(text, m.index + m[0].length);
    let v: Value;
    try { v = r.value(); } catch { continue; }
    record(v);
    if (!(v instanceof Map) || nameOf(v.get("Type")) !== "ObjStm") continue;
    // The stream's bytes: after "stream" and its line end, up to /Length bytes when it is direct.
    const at = text.indexOf("stream", r.i);
    if (at < 0 || at - r.i > 32) continue;
    let start = at + 6;
    if (text[start] === "\r") start++;
    if (text[start] === "\n") start++;
    const length = v.get("Length");
    const end = typeof length === "number" ? start + length : text.indexOf("endstream", start);
    const filter = v.get("Filter"), flate = nameOf(filter) === "FlateDecode" || (Array.isArray(filter) && filter.length === 1 && nameOf(filter[0]) === "FlateDecode");
    if (end <= start || !flate || v.has("DecodeParms")) continue;
    let inner: string;
    try { inner = inflateSync(Buffer.from(text.slice(start, end), "latin1"), { maxOutputLength: 64 << 20 }).toString("latin1"); } catch { continue; }
    const first = v.get("First");
    if (typeof first !== "number") continue;
    const ir = new Reader(inner, first);
    for (let k = 0, n = Number(v.get("N")) || 0; k < n; k++) {
      try { record(ir.value()); } catch { break; }
    }
  }
  return found;
}

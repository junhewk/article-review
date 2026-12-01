/** The compatibility layer against Python itself: each case runs here and in scripts/port/oracle.py. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { contentHash, dumps, floatRepr } from "./json.ts";
import * as re from "./regex.ts";
import { casefold, cpFind, cpLength, cpOffset, cpSlice, isalnum, isdecimal, isdigit, isspace, lstrip, rstrip, splitWhitespace, strip } from "./text.ts";
import { writePrivateJson } from "./files.ts";
import { oracle, python, repo } from "../oracle.ts";
import { assertPrivateFile } from "../../../test/support/private-file.ts";

// Deterministic inputs that reach the places where Python and JavaScript differ: astral characters,
// Hangul, Python-only whitespace (\x1c-\x1f, \x85) and the BOM JavaScript calls whitespace, digits
// beyond ASCII, case folding beyond lowercasing (ß, ſ, the Kelvin sign, final sigma, Cherokee), lines.
const ALPHABET = ["a", "Z", "_", "0", "9", "٣", "１", "一", "가", "힣", "ß", "ẞ", "ſ", "K", "Σ", "ς", "ꭰ", "İ", "ﬁ", "é", "é", "😀", "𝒜", " ", "\t", "\n", "\r", "\x1c", "\x85", "\u00a0", "\u3000", "\ufeff", "\u2028", ".", ",", ";", ":", "-", "–", "(", ")", "[", "]", "^", "’", "'", "\"", "\\", "/", "1", "2", "20", "doi", "10.1234/", "참고문헌", "References", "Smith", "et al."];
function strings(count: number, seed = 7): string[] {
  let x = seed;
  const next = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
  return Array.from({ length: count }, () => Array.from({ length: 1 + Math.floor(next() * 12) }, () => ALPHABET[Math.floor(next() * ALPHABET.length)]).join(""));
}
const SAMPLES = [
  "", "\n", "Smith J, Lee K. Road markings. Test J. 2020;1:1-3. doi:10.1234/test-one\n",
  "[1] Smith J. Title. 2020.\n[2] Jones K. Other. 2021.", "표지 개선은 길찾기를 돕는다 [1,2]. 효과는 다르다.[^3]",
  "Smith (2020) and (Lee et al., 2019a; Kim, 2001)", "참고문헌\n\n홍길동, 『책』 (서울: 출판사, 2001), 23쪽.",
  "Line one\nLine two\n", "  padded\u3000\x1c ", "10.1101/2020.01.01.123456v2", "arXiv:2101.00001v3",
  "World Health Organization. (2020). Report.", "a\u2028b\u2029c", "😀 emoji 😀\n",
];

test("unicode.ts is what the core's Python generates today", () => {
  const fresh = python([path.join(repo, "scripts/port/unicode-tables.py")]);
  assert.equal(fs.readFileSync(path.join(repo, "src/core/compat/unicode.ts"), "utf8"), fresh, "regenerate with scripts/port/unicode-tables.py");
});

test("json.dumps bytes and the content hash match Python", () => {
  const values: unknown[] = [null, true, false, 0, -7, 2 ** 53 - 1, 1.5, -0.25, 1e-5, 1.5e300, "", ...SAMPLES, "\x7f\x00\x1f\u2028",
    { b: 1, a: [1, "x", { "é": null, "😀": 2, "z": [] }], "": {}, "ﬀ": "😀" }, [[], {}, [{}]],
    { "￿": 1, "😀": 2, "a": 3 }, Object.fromEntries(SAMPLES.map((s, i) => [s, i]))];
  const cases = values.flatMap(value => [false, true].flatMap(sort_keys => [false, true].flatMap(ensure_ascii =>
    [undefined, 2].map(indent => ({ op: "dumps", value, sort_keys, ensure_ascii, indent })))));
  const got = oracle([...cases, ...values.map(value => ({ op: "hash", value }))]);
  cases.forEach((c, i) => assert.equal(dumps(c.value, { sortKeys: c.sort_keys, ensureAscii: c.ensure_ascii, indent: c.indent }), got[i], JSON.stringify(c)));
  values.forEach((v, i) => assert.equal(contentHash(v), got[cases.length + i]));
});

test("float repr matches Python", () => {
  const values = [0.1, 1.5, 100.0, 1e15, 1e16, 1.234e16, 1e-4, 9.99e-5, 1e-7, 123456.789, 5e-324, 1.7976931348623157e308, -2.5e-10, 0.30000000000000004];
  const [expected] = oracle([{ op: "float", values }]);
  assert.deepEqual(values.map(floatRepr), expected);
});

test("str methods, code point lengths, slices and find match Python", () => {
  const inputs = [...SAMPLES, ...strings(400)];
  const cases = inputs.map(s => ({ op: "text", s, chars: ".: ’", slices: [[0, 3], [1, -1], [-4, null], [2, 2], [null, -2]], find: [["a", 0], ["😀", 1], ["\n", 2]] }));
  const got = oracle(cases);
  cases.forEach((c, i) => {
    const s = c.s, want = got[i];
    assert.deepEqual({
      casefold: casefold(s), strip: strip(s), lstrip: lstrip(s), rstrip: rstrip(s), split: splitWhitespace(s), len: cpLength(s),
      isspace: isspace(s), isalnum: isalnum(s), isdigit: isdigit(s), isdecimal: isdecimal(s), stripChars: strip(s, c.chars),
      slices: c.slices.map(([a, b]) => cpSlice(s, a, b)), find: c.find.map(([sub, start]) => cpFind(s, sub as string, start as number)),
    }, want, JSON.stringify(s));
  });
});

const FEATURES: [string, number][] = [
  ["\\w+", 0], ["\\W+", 0], ["\\d+", 0], ["\\s+", 0], ["\\S+", 0], ["\\bSmith\\b", 0], ["\\B", 0], ["^\\s*$", 0], ["^.+$", re.M],
  [".", re.S], ["x*", 0], ["a|ab", 0], ["(a)|(b)", 0], ["(\\w)(\\d)?", 0], ["[\\w'’\\-]+", 0], ["[]a]", 0], ["[^]a]+", 0],
  ["\\[\\^([^\\]\\s]+)\\]", 0], ["(?P<y>(?:19|20)\\d{2})", 0], ["(?i)smith", 0], ["smith", re.I], ["ss", re.I], ["k", re.I],
  ["σ", re.I], ["a{,2}", 0], ["a{2,}", 0], ["{", 0], ["\\$", 0], ["$", 0], ["\\Z", 0], ["\\A\\w", 0], ["(?<=\\d)\\.", 0],
  ["(?<!\\w)doi", re.I], ["\\x41|\\u00e9|\\U0001F600", 0], ["\\ \\#\\&\\~", 0], ["(\\d)\\1", 0], ["\\s*", 0], ["", 0],
];

test("the core's own patterns and Python's regex features behave as in Python", () => {
  const [corePatterns] = oracle([{ op: "core_patterns" }]) as [{ file: string; pattern: string; flags: number }[]];
  assert.ok(corePatterns.length > 25, "the core's literal patterns were found");
  const patterns: [string, number][] = [...corePatterns.map(p => [p.pattern, p.flags] as [string, number]), ...FEATURES];
  const inputs = [...SAMPLES, ...strings(60, 11)];
  const cases = patterns.flatMap(([pattern, flags]) => inputs.map(s => ({ op: "regex", pattern, flags, s, repl: "<\\g<0>>\\n" })));
  const got = oracle(cases);
  const span = (s: string, m: re.Match | null) => m && [cpOffset(s, m.start()), cpOffset(s, m.end()), m.groups()];
  cases.forEach((c, i) => {
    const want = got[i];
    let p: re.Pattern;
    try { p = re.compile(c.pattern, c.flags); } catch (e) {
      assert.ok(want.error, `${c.pattern}: refused here (${(e as Error).message}) but Python compiles it`); return;
    }
    if (want.error) assert.fail(`${c.pattern}: Python refuses it (${want.error}) but it compiled here`);
    assert.deepEqual({
      search: span(c.s, p.search(c.s)), match: span(c.s, p.match(c.s)), fullmatch: span(c.s, p.fullmatch(c.s)),
      findall: p.findall(c.s), sub: p.sub(c.repl, c.s), split: p.split(c.s),
    }, want, `${JSON.stringify(c.pattern)} flags ${c.flags} on ${JSON.stringify(c.s)}`);
  });
});

test("re.escape matches Python and its output matches literally", () => {
  const inputs = [...SAMPLES, ...strings(80, 3), "()[]{}?*+-|^$\\.&~# \t\n\r\v\f"];
  const got = oracle(inputs.map(s => ({ op: "escape", s })));
  inputs.forEach((s, i) => { assert.equal(re.escape(s), got[i]); assert.ok(re.fullmatch(re.escape(s), s), JSON.stringify(s)); });
});

test("a private JSON file is written whole, 0600, with Python's indent=2 bytes", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crp-compat-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "state", "x.json"), value = { b: [1, { "é": "😀" }], a: {} };
  writePrivateJson(file, value);
  const [indented] = oracle([{ op: "dumps", value, ensure_ascii: false, indent: 2 }]);
  assert.equal(fs.readFileSync(file, "utf8"), indented + "\n");
  assertPrivateFile(file);
  if (process.platform !== "win32") assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["x.json"]);
});

/** The numbers check (numbers.ts): distributions against R, the scan, and requested calculations; synthetic text only. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CorrectableToolInput } from "./errors.ts";
import { calculate, grim, grimmer, pValue, printed, scanNumbers } from "./numbers.ts";

const close = (actual: number, expected: number, label: string) =>
  assert.ok(Math.abs(actual - expected) <= Math.max(1e-10, Math.abs(expected) * 1e-8), `${label}: ${actual} vs ${expected}`);

test("p values match R's pt, pf, pchisq and pnorm", () => {
  close(pValue.t(2.2, 28), 0.0362254847788378, "t(28) = 2.2");
  close(pValue.t(2.1, 30), 0.0442424712623236, "t(30) = 2.1");
  close(pValue.t(0.5, 3.5), 0.646850439322551, "t(3.5) = 0.5");
  close(pValue.t(25, 100), 8.23198089700596e-45, "t(100) = 25");
  close(pValue.F(4.12, 2, 45), 0.0227470722420644, "F(2, 45) = 4.12");
  close(pValue.F(1.5, 1, 1000), 0.220959783732682, "F(1, 1000) = 1.5");
  close(pValue.chi2(6.3, 2), 0.0428521268670402, "χ²(2) = 6.3");
  close(pValue.chi2(3.84, 1), 0.050043521248705, "χ²(1) = 3.84");
  close(pValue.chi2(120, 80), 0.00254819230361332, "χ²(80) = 120");
  close(pValue.z(1.96), 0.0499957902964409, "z = 1.96");
  close(pValue.r(0.35, 48), 0.0127154451429579, "r(48) = .35");
  assert.deepEqual(printed("−.036"), { text: "−.036", value: -0.036, decimals: 3 });
  assert.equal(printed("p"), null);
});

const doc = (texts: string[], references: string[] = []) => ({ sha256: "synthetic-numbers", segments: [
  ...texts.map((text, i) => ({ segment_id: `seg-${String(i + 1).padStart(5, "0")}`, locator: `p:${i + 1}`, kind: "paragraph", text })),
  ...(references.length ? [{ segment_id: "seg-00090", locator: "h", kind: "heading", text: "References" }] : []),
  ...references.map((text, i) => ({ segment_id: `seg-0009${i + 1}`, locator: `r:${i + 1}`, kind: "paragraph", text })),
] });

test("the scan recomputes tests, percentages and ratio intervals in the running text, not the bibliography", () => {
  const d = doc([
    "Groups differed, t(28) = 2.20, p = .036, and again t(28) = 2.20, p = .36.",
    "F(2, 45) = 4.12, p < .05; χ2(2) = 6.30, p = .040; t = 2.10, df = 30, p = .022; r(48) = .35, p = .013; z = 1.96, p = .05.",
    "Of the sample, 12/40 (35%) agreed, 12 of 40 (30.0%) stayed, and 40명 중 12명(30%) left.",
    "OR 1.52 (95% CI 1.10–2.10); HR 0.80 (0.60-1.30), p = .01; RR 2.0 (95% CI 1.1–2.5); OR 3.1 (95% CI 1.2–2.9).",
    "A difference was seen (p = .03), and the OR was 1.5 in that group.",
  ], ["Smith J. t(10) = 1.0, p = .9. J Test 2001;1:1-2."]);
  const { findings, unpairedP } = scanNumbers(d);
  assert.deepEqual(findings.map(f => [f.quote, f.status, f.note]), [
    ["t(28) = 2.20, p = .036", "consistent", null],
    ["t(28) = 2.20, p = .36", "decision_error", null],
    ["t = 2.10, df = 30, p = .022", "inconsistent", "consistent if the test was one-tailed"],
    ["F(2, 45) = 4.12, p < .05", "consistent", null],
    ["χ2(2) = 6.30, p = .040", "inconsistent", null],
    ["r(48) = .35, p = .013", "consistent", null],
    ["z = 1.96, p = .05", "consistent", null],
    ["12/40 (35%)", "inconsistent", null],
    ["12 of 40 (30.0%)", "consistent", null],
    ["40명 중 12명(30%)", "consistent", null],
    ["OR 1.52 (95% CI 1.10–2.10)", "consistent", null],
    ["HR 0.80 (0.60-1.30), p = .01", "decision_error", "the p value disagrees with the interval"],
    ["RR 2.0 (95% CI 1.1–2.5)", "not_centred", "not centred on the log scale; an exact or profile interval need not be"],
    ["OR 3.1 (95% CI 1.2–2.9)", "inconsistent", null],
  ]);
  assert.equal(findings[1].computed, "p 0.0358–0.0366 (two-tailed)", "the range the statistic's rounding allows");
  assert.equal(findings[7].computed, "30%");
  assert.equal(unpairedP, 1, "a p value with no statistic is counted, not checked");
});

test("GRIM and GRIMMER on whole-number data", () => {
  assert.equal(grim(printed("3.47")!, 15).status, "consistent");
  assert.deepEqual(grim(printed("3.48")!, 15), { status: "inconsistent", computed: "nearest 52/15 = 3.47", note: "no whole total gives this mean" });
  assert.equal(grim(printed("3.48")!, 150).status, "not_informative");
  assert.equal(grim(printed("3.50")!, 15).status, "inconsistent");
  assert.equal(grim(printed("3.50")!, 15, 2).status, "consistent", "two items double the cells");
  assert.equal(grimmer(printed("3.00")!, printed("1.00")!, 5).status, "consistent");
  assert.equal(grimmer(printed("3.00")!, printed("1.10")!, 5).status, "inconsistent");
});

test("a requested calculation takes values only as printed in the named blocks", () => {
  const d = doc(["Table 2. Control: M = 3.48 (SD 1.10), n = 15; treated 11, 12 and 13 of 40 in total (n = 36)."]);
  const c = calculate(d, { kind: "grim", values: { mean: "3.48", n: "15" }, blocks: ["seg-00001"], label: "Table 2, control" }, "C1");
  assert.deepEqual([c.id, c.status, c.label, c.values.items], ["C1", "inconsistent", "Table 2, control", 1]);
  assert.equal(calculate(d, { kind: "sum", values: { parts: ["11", "12", "13"], total: "36" }, blocks: ["seg-00001"] }, "C2").status, "consistent");
  const fails = (request: object, message: RegExp) => assert.throws(() => calculate(d, request as any, "C9"),
    (e: unknown) => e instanceof CorrectableToolInput && message.test(e.message));
  fails({ kind: "grim", values: { mean: "3.5", n: "15" }, blocks: ["seg-00001"] }, /mean "3.5" is not printed in seg-00001/);
  fails({ kind: "grim", values: { mean: "3.48", n: "1" }, blocks: ["seg-00001"] }, /n "1" is not printed/);
  fails({ kind: "grim", values: { mean: "3.48" }, blocks: ["seg-00001"] }, /needs n/);
  fails({ kind: "grim", values: { mean: "3.48", n: "15" }, blocks: ["seg-00077"] }, /Name the blocks/);
  fails({ kind: "mean", values: {}, blocks: ["seg-00001"] }, /Unknown calculation mean/);
  fails({ kind: "test_p", values: { test: "F", statistic: "3.48", df: ["15"], p: "1.10" }, blocks: ["seg-00001"] }, /F needs df with two values/);
});

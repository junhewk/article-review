/**
 * The numbers check: reported statistics recomputed, with no model. Two parts.
 *
 * - scanNumbers(): every block of running text and notes (not the bibliography or page furniture)
 *   is searched for statistics in recognisable forms, and each is recomputed:
 *   - a test statistic with its degrees of freedom and p value: t(df), "t = …, df = …", F(d1, d2),
 *     χ²(df), r(df), z. As statcheck does, the p values the reported statistic allows, given its
 *     rounding, are compared with the reported p ("=", "<", ">"), two-tailed for t, r and z. A
 *     mismatch that moves p across .05 is a decision error; one that a one-tailed test explains is
 *     said to be so.
 *   - a count and its denominator with a percentage: "12/40 (35%)", "12 of 40 (30.0%)", "40명 중
 *     12명(30%)".
 *   - a ratio measure (OR, RR, HR, IRR and their adjusted forms) with a confidence interval: the
 *     estimate must lie in the interval and, on the log scale, at its centre (allowing for
 *     rounding; an exact or profile interval need not be centred, so that is a softer flag), and a
 *     p value given with it must agree with the interval (95% assumed).
 *   p values with no statistic beside them are counted, not checked.
 * - calculate(): a check the agent asks for, for numbers the scan cannot pair (a mean in a table
 *   with its n, a row of counts and its total). The agent gives each value as printed and the
 *   blocks it is printed in; every value must appear there as written. Kinds: grim, grimmer,
 *   percent, sum, test_p, ratio_ci, two_by_two (events and totals in two groups against a printed
 *   odds ratio, χ² or p) and power_two_proportions (a stated sample size against two proportions,
 *   power and alpha). GRIM is informative only when n × items < 10^decimals; GRIMMER is for
 *   single-item integer data.
 *
 * Results are candidates for a person to check, labelled consistent, inconsistent,
 * decision_error, not_centred or not_informative; nothing here judges the paper.
 */
import { CorrectableToolInput } from "./errors.ts";
import { structureOf } from "./document-structure.ts";

type Obj = Record<string, any>;
export const NUMBERS_VERSION = "numbers-check-1";
export type Status = "consistent" | "inconsistent" | "decision_error" | "not_centred" | "not_informative";

// ---------------------------------------------------------------------------------------------
// Distributions.

function logGamma(x: number): number {
  const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, tmp = x + 5.5, ser = 1.000000000190015;
  tmp -= (x + 0.5) * Math.log(tmp);
  for (const c of g) ser += c / ++y;
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}

function betaFraction(a: number, b: number, x: number): number {
  const tiny = 1e-300;
  let c = 1, d = 1 - (a + b) * x / (a + 1);
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 1000; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((a + m2 - 1) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c; if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d; h *= d * c;
    aa = -(a + m) * (a + b + m) * x / ((a + m2) * (a + m2 + 1));
    d = 1 + aa * d; if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c; if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-15) break;
  }
  return h;
}

/** The regularized incomplete beta function I_x(a, b). */
export function incompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? front * betaFraction(a, b, x) / a : 1 - front * betaFraction(b, a, 1 - x) / b;
}

/** The regularized upper incomplete gamma function Q(a, x). */
export function upperGamma(a: number, x: number): number {
  if (x <= 0) return 1;
  const lead = Math.exp(-x + a * Math.log(x) - logGamma(a));
  if (x < a + 1) {
    let sum = 1 / a, term = sum;
    for (let n = 1; n < 1000; n++) { term *= x / (a + n); sum += term; if (Math.abs(term) < Math.abs(sum) * 1e-16) break; }
    return 1 - sum * lead;
  }
  const tiny = 1e-300;
  let b = x + 1 - a, c = 1 / tiny, d = 1 / b, h = d;
  for (let i = 1; i < 1000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b; if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c; if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-16) break;
  }
  return lead * h;
}

/** Two-tailed p for t, r and z; upper-tail p for F and χ². */
export const pValue = {
  t: (t: number, df: number) => incompleteBeta(df / (df + t * t), df / 2, 0.5),
  z: (z: number) => upperGamma(0.5, z * z / 2),
  r: (r: number, df: number) => Math.abs(r) >= 1 ? 0 : incompleteBeta(df / (df + df * r * r / (1 - r * r)), df / 2, 0.5),
  F: (f: number, d1: number, d2: number) => f <= 0 ? 1 : incompleteBeta(d2 / (d2 + d1 * f), d2 / 2, d1 / 2),
  chi2: (x: number, df: number) => upperGamma(df / 2, x / 2),
};

const normalCdf = (z: number) => z >= 0 ? 1 - pValue.z(z) / 2 : pValue.z(-z) / 2;
/** The normal quantile Φ⁻¹(p), by bisection on the upper tail. */
export function normalQuantile(p: number): number {
  if (!(p > 0 && p < 1)) throw new RangeError("p must be between 0 and 1");
  const tail = Math.min(p, 1 - p);
  let low = 0, high = 40;
  for (let i = 0; i < 200; i++) { const mid = (low + high) / 2; if (pValue.z(mid) / 2 > tail) low = mid; else high = mid; }
  const z = (low + high) / 2;
  return p >= 0.5 ? z : -z;
}

// ---------------------------------------------------------------------------------------------
// Numbers as printed.

export type Printed = { text: string; value: number; decimals: number };
const MINUS = /[−–‐-]/g;
/** A number as printed: its value and how many decimals it shows ("−.036" → −0.036, 3). */
export function printed(text: string): Printed | null {
  const t = text.replace(MINUS, "-").replace(/\s+/g, "").replace(/,(?=\d{3}(?!\d))/g, "");
  if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(t)) return null;
  const dot = t.indexOf(".");
  return { text, value: Number(t.startsWith("-.") ? t.replace("-.", "-0.") : t.startsWith(".") ? "0" + t : t), decimals: dot < 0 ? 0 : t.length - dot - 1 };
}
const half = (p: Printed) => 0.5 * 10 ** -p.decimals;
const EPS = 1e-9;
const fmt = (x: number) => x === 0 ? "0" : Math.abs(x) < 0.0001 ? x.toExponential(1) : String(Number(x.toPrecision(3)));

/** The p values a test allows, given the statistic's rounding: [smallest, largest]. */
function pRange(test: string, stat: Printed, df: number[]): [number, number] | null {
  const x = Math.abs(stat.value), h = half(stat);
  const at = (v: number) => test === "t" ? pValue.t(v, df[0]) : test === "z" ? pValue.z(v) : test === "r" ? pValue.r(Math.min(v, 1), df[0])
    : test === "F" ? pValue.F(v, df[0], df[1]) : pValue.chi2(v, df[0]);
  if (df.some(d => !(d > 0))) return null;
  return [at(x + h), at(Math.max(x - h, 0))];
}

type Reported = { op: "=" | "<" | ">"; p: Printed };
function agrees([lo, hi]: [number, number], r: Reported): boolean {
  if (r.op === "<") return lo < r.p.value + EPS;
  if (r.op === ">") return hi > r.p.value - EPS;
  // "p = .000" is printed for p < .0005.
  const h = half(r.p), low = r.p.value === 0 ? 0 : r.p.value - h;
  return hi >= low - EPS && lo <= r.p.value + h + EPS;
}
/** Whether the reported p says significant at .05 while every allowed p says otherwise, or the reverse. */
function decisionError([lo, hi]: [number, number], r: Reported): boolean {
  const says = r.op === "<" ? r.p.value <= 0.05 + EPS : r.op === ">" ? false : r.p.value < 0.05;
  const saysNot = r.op === ">" ? r.p.value >= 0.05 - EPS : r.op === "=" && r.p.value >= 0.05;
  return (says && lo >= 0.05) || (saysNot && hi < 0.05);
}

export type Finding = {
  id: string; kind: "test" | "percent" | "ratio_ci"; blockId: string; locator: string; quote: string;
  status: Status; computed: string; note: string | null;
};

const NUM = String.raw`[-−–]?\s?(?:\d+(?:\.\d+)?|\.\d+)`;
const DF = String.raw`\d+(?:\.\d+)?`;
const P = String.raw`[,;]?\s*(?:two[- ]tailed\s*)?p\s*([<>=≤≥])\s*(\d?\.\d+|\d)`;
const TESTS: Array<{ test: string; pattern: RegExp; read: (m: RegExpExecArray) => { df: string[]; stat: string } }> = [
  { test: "t", pattern: new RegExp(String.raw`\bt\s*\(\s*(${DF})\s*\)\s*=\s*(${NUM})\s*${P}`, "gu"), read: m => ({ df: [m[1]], stat: m[2] }) },
  { test: "t", pattern: new RegExp(String.raw`\bt\s*=\s*(${NUM})\s*,\s*df\s*=\s*(${DF})\s*${P}`, "gu"), read: m => ({ df: [m[2]], stat: m[1] }) },
  { test: "F", pattern: new RegExp(String.raw`\bF\s*\(\s*(${DF})\s*,\s*(${DF})\s*\)\s*=\s*(${NUM})\s*${P}`, "gu"), read: m => ({ df: [m[1], m[2]], stat: m[3] }) },
  { test: "chi2", pattern: new RegExp(String.raw`(?:χ\s*2|χ²|Χ2|chi[- ]?squared?|\bX2)\s*\(\s*(${DF})\s*(?:,\s*N\s*=\s*\d+\s*)?\)\s*=\s*(${NUM})\s*${P}`, "giu"), read: m => ({ df: [m[1]], stat: m[2] }) },
  { test: "r", pattern: new RegExp(String.raw`\br\s*\(\s*(\d+)\s*\)\s*=\s*(${NUM})\s*${P}`, "gu"), read: m => ({ df: [m[1]], stat: m[2] }) },
  { test: "z", pattern: new RegExp(String.raw`\b[zZ]\s*=\s*(${NUM})\s*${P}`, "gu"), read: m => ({ df: [], stat: m[1] }) },
];
const OP: Record<string, Reported["op"]> = { "=": "=", "<": "<", "≤": "<", ">": ">", "≥": ">" };
const TEST_NAME: Record<string, string> = { t: "t", F: "F", chi2: "χ²", r: "r", z: "z" };

/** A test statistic's check: the allowed p range against the reported p. */
export function checkTest(test: string, stat: Printed, df: number[], reported: Reported): { status: Status; computed: string; note: string | null } {
  const range = pRange(test, stat, df);
  if (!range) return { status: "not_informative", computed: "degrees of freedom missing", note: null };
  const computed = range[0] === range[1] || fmt(range[0]) === fmt(range[1]) ? `p = ${fmt(range[0])}` : `p ${fmt(range[0])}–${fmt(range[1])}`;
  const twoTailed = ["t", "r", "z"].includes(test) ? " (two-tailed)" : "";
  if (agrees(range, reported)) return { status: "consistent", computed: computed + twoTailed, note: null };
  const oneTailed = twoTailed && agrees([range[0] / 2, range[1] / 2], reported);
  return { status: decisionError(range, reported) ? "decision_error" : "inconsistent", computed: computed + twoTailed,
    note: oneTailed ? "consistent if the test was one-tailed" : null };
}

/** A count over its denominator against the printed percentage. */
export function checkPercent(n: Printed, total: Printed, percent: Printed): { status: Status; computed: string; note: string | null } {
  if (total.value <= 0) return { status: "not_informative", computed: "denominator is zero", note: null };
  const value = 100 * n.value / total.value;
  const status: Status = n.value > total.value ? "inconsistent" : Math.abs(value - percent.value) <= half(percent) + EPS ? "consistent" : "inconsistent";
  return { status, computed: `${fmt(value)}%`, note: n.value > total.value ? "the count exceeds its denominator" : null };
}

/** A ratio estimate and its 95% interval: inside it, centred on the log scale, and agreeing with p if one is given. */
export function checkRatio(estimate: Printed, lower: Printed, upper: Printed, reported: Reported | null): { status: Status; computed: string; note: string | null } {
  const [e, l, u] = [estimate, lower, upper].map(p => p.value);
  if (!(l > 0 && u > 0 && e > 0) || l > u) return { status: "inconsistent", computed: "interval not positive and ordered", note: null };
  if (e + half(estimate) < l - half(lower) - EPS || e - half(estimate) > u + half(upper) + EPS)
    return { status: "inconsistent", computed: `estimate outside ${l}–${u}`, note: null };
  const lows = [l - half(lower), l + half(lower)].filter(v => v > 0), highs = [u - half(upper), u + half(upper)];
  const centres = lows.flatMap(a => highs.map(b => Math.sqrt(a * b)));
  const centre = Math.sqrt(l * u), lowCentre = Math.min(...centres), highCentre = Math.max(...centres);
  const centred = e + half(estimate) >= lowCentre - EPS && e - half(estimate) <= highCentre + EPS;
  const ses = lows.flatMap(a => highs.map(b => (Math.log(b) - Math.log(a)) / (2 * 1.959964)));
  const estimates = [e - half(estimate), e + half(estimate)].filter(v => v > 0);
  const ps = estimates.flatMap(x => ses.map(se => pValue.z(Math.log(x) / se)));
  const range: [number, number] = [Math.min(...ps), Math.max(...ps)];
  const computed = `centre ${fmt(centre)}; p ${fmt(range[0])}–${fmt(range[1])} from the interval`;
  if (reported && !agrees(range, reported))
    return { status: decisionError(range, reported) ? "decision_error" : "inconsistent", computed, note: "the p value disagrees with the interval" };
  if (!centred) return { status: "not_centred", computed, note: "not centred on the log scale; an exact or profile interval need not be" };
  return { status: "consistent", computed, note: null };
}

const PERCENTS: Array<{ pattern: RegExp; read: (m: RegExpExecArray) => [string, string, string] }> = [
  { pattern: /(?<![\d.])(\d+)\s*\/\s*(\d+)\s*\(\s*(\d+(?:\.\d+)?)\s*%\s*\)/gu, read: m => [m[1], m[2], m[3]] },
  { pattern: /(?<![\d.])(\d+)\s+(?:of|out of)\s+(\d+)\s*\(\s*(\d+(?:\.\d+)?)\s*%\s*\)/gu, read: m => [m[1], m[2], m[3]] },
  { pattern: /(?<![\d.])(\d+)\s*명\s*중\s*(\d+)\s*명?\s*\(\s*(\d+(?:\.\d+)?)\s*%\s*\)/gu, read: m => [m[2], m[1], m[3]] },
];
const RATIO = new RegExp(String.raw`\b(a?ORs?|a?RRs?|a?HRs?|IRR|odds ratios?|risk ratios?|hazard ratios?|rate ratios?)\b\s*(?:[=:]\s*|,\s*|\s)(\d+(?:\.\d+)?)\s*[,;]?\s*(\(|\[)?\s*(95\s*%\s*(?:CI|confidence interval)\s*[:=,]?\s*)?(\(|\[)?\s*(\d+(?:\.\d+)?)\s*(?:-|–|—|to|,)\s*(\d+(?:\.\d+)?)\s*[\])]?(?:\s*${P})?`, "giu");
const LONE_P = /\bp\s*[<>=≤≥]\s*\d?\.\d+/giu;

/** Every recognisable statistic in the running text and notes, recomputed. */
export function scanNumbers(document: Obj): { findings: Finding[]; unpairedP: number; blocks: number } {
  const roles = structureOf(document).roles, findings: Finding[] = [];
  let unpairedP = 0, blocks = 0;
  document.segments.forEach((block: Obj, i: number) => {
    if (["references", "excluded"].includes(roles[i].section)) return;
    const text: string = block.text;
    blocks++;
    const covered: Array<[number, number]> = [];
    const add = (m: RegExpExecArray, kind: Finding["kind"], check: { status: Status; computed: string; note: string | null }) => {
      covered.push([m.index, m.index + m[0].length]);
      findings.push({ id: `N${findings.length + 1}`, kind, blockId: block.segment_id, locator: block.locator, quote: m[0].trim(), ...check });
    };
    for (const { test, pattern, read } of TESTS) {
      for (const m of text.matchAll(pattern)) {
        if (covered.some(([a, b]) => m.index! < b && m.index! + m[0].length > a)) continue;
        const { df, stat } = read(m as RegExpExecArray), s = printed(stat), p = printed(m.at(-1)!);
        const dfs = df.map(d => Number(d));
        if (!s || !p) continue;
        add(m as RegExpExecArray, "test", checkTest(test, s, dfs, { op: OP[m.at(-2)!], p }));
      }
    }
    for (const { pattern, read } of PERCENTS) {
      for (const m of text.matchAll(pattern)) {
        const [n, total, percent] = read(m as RegExpExecArray).map(v => printed(v)!);
        add(m as RegExpExecArray, "percent", checkPercent(n, total, percent));
      }
    }
    for (const m of text.matchAll(RATIO)) {
      if (!m[3] && !m[4] && !m[5]) continue; // an interval needs a bracket or "CI"
      const [estimate, lower, upper] = [m[2], m[6], m[7]].map(v => printed(v)!);
      const reported = m[9] ? { op: OP[m[8]], p: printed(m[9])! } : null;
      add(m as RegExpExecArray, "ratio_ci", checkRatio(estimate, lower, upper, reported));
    }
    for (const m of text.matchAll(LONE_P)) if (!covered.some(([a, b]) => m.index! >= a && m.index! < b)) unpairedP++;
  });
  return { findings, unpairedP, blocks };
}

// ---------------------------------------------------------------------------------------------
// Calculations the agent asks for.

export const CALCULATIONS = ["grim", "grimmer", "percent", "sum", "test_p", "ratio_ci", "two_by_two", "power_two_proportions"] as const;
export type Calculation = { id: string; kind: string; label: string; values: Obj; blocks: string[]; status: Status; computed: string; note: string | null };

const REQUIRED: Record<string, string[]> = {
  grim: ["mean", "n"], grimmer: ["mean", "sd", "n"], percent: ["count", "total", "percent"], sum: ["parts", "total"],
  test_p: ["test", "statistic", "p"], ratio_ci: ["estimate", "lower", "upper"],
  two_by_two: ["events1", "total1", "events2", "total2"], power_two_proportions: ["percent1", "percent2", "n", "power", "alpha"],
};
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A requested check: every printed value must appear, as written, in one of the named blocks. */
export function calculate(document: Obj, request: Obj, id: string): Calculation {
  const kind = request.kind;
  if (!CALCULATIONS.includes(kind)) throw new CorrectableToolInput(`Unknown calculation ${kind}; use one of ${CALCULATIONS.join(", ")}`);
  const values: Obj = request.values ?? {};
  const missing = REQUIRED[kind].filter(k => values[k] === undefined);
  if (missing.length) throw new CorrectableToolInput(`A ${kind} calculation needs ${missing.join(", ")}`);
  const blocks: Obj[] = (request.blocks ?? []).map((b: string) => document.segments.find((s: Obj) => s.segment_id === b));
  if (!blocks.length || blocks.some(b => !b)) throw new CorrectableToolInput("Name the blocks (seg-…) where the values are printed; use source_search or source_read to find them");
  const text = blocks.map(b => b.text).join("\n");
  const take = (name: string, value: unknown): Printed => {
    const p = typeof value === "string" ? printed(value) : null;
    if (!p) throw new CorrectableToolInput(`${name} must be a number as printed, as a string (such as "3.47" or ".036")`);
    if (!new RegExp(String.raw`(?<![\d.])${escape(value as string)}(?!\d|[.,]\d)`).test(text))
      throw new CorrectableToolInput(`${name} "${value}" is not printed in ${request.blocks.join(", ")}; give it exactly as written there`);
    return p;
  };
  const items = Number.isInteger(request.items) && request.items > 0 ? request.items : 1;
  let check: { status: Status; computed: string; note: string | null };
  if (kind === "grim" || kind === "grimmer") {
    const mean = take("mean", values.mean), n = take("n", values.n);
    if (!Number.isInteger(n.value) || n.value < 1) throw new CorrectableToolInput("n must be a whole number");
    check = kind === "grim" ? grim(mean, n.value, items) : grimmer(mean, take("sd", values.sd), n.value);
  } else if (kind === "percent") {
    check = checkPercent(take("count", values.count), take("total", values.total), take("percent", values.percent));
  } else if (kind === "sum") {
    if (!Array.isArray(values.parts) || values.parts.length < 2) throw new CorrectableToolInput("parts must list at least two numbers as printed");
    const parts = values.parts.map((p: unknown, i: number) => take(`parts[${i}]`, p)), total = take("total", values.total);
    const sum = parts.reduce((a: number, p: Printed) => a + p.value, 0);
    const slack = parts.reduce((a: number, p: Printed) => a + half(p), 0) + half(total);
    check = { status: Math.abs(sum - total.value) <= slack + EPS ? "consistent" : "inconsistent", computed: `sum ${fmt(sum)}`, note: null };
  } else if (kind === "test_p") {
    const test = String(values.test);
    if (!["t", "F", "chi2", "r", "z"].includes(test)) throw new CorrectableToolInput("test must be t, F, chi2, r or z");
    const df = (values.df ?? []).map((d: unknown, i: number) => take(`df[${i}]`, d).value);
    if ((test === "F" && df.length !== 2) || (["t", "chi2", "r"].includes(test) && df.length !== 1))
      throw new CorrectableToolInput(test === "F" ? "F needs df with two values" : `${test} needs df with one value`);
    const op = OP[String(values.comparison ?? "=")];
    if (!op) throw new CorrectableToolInput("comparison must be =, < or >");
    check = checkTest(test, take("statistic", values.statistic), df, { op, p: take("p", values.p) });
  } else if (kind === "ratio_ci") {
    const op = values.p === undefined ? null : OP[String(values.comparison ?? "=")];
    if (values.p !== undefined && !op) throw new CorrectableToolInput("comparison must be =, < or >");
    check = checkRatio(take("estimate", values.estimate), take("lower", values.lower), take("upper", values.upper),
      values.p === undefined ? null : { op: op!, p: take("p", values.p) });
  } else if (kind === "two_by_two") {
    const count = (name: string) => {
      const p = take(name, values[name]);
      if (!Number.isInteger(p.value) || p.value < 0) throw new CorrectableToolInput(`${name} must be a whole number`);
      return p.value;
    };
    const [e1, t1, e2, t2] = ["events1", "total1", "events2", "total2"].map(count);
    if (e1 > t1 || e2 > t2 || !t1 || !t2) throw new CorrectableToolInput("Each group's events must be at most its total, and totals above zero");
    if (["estimate", "statistic", "p"].every(k => values[k] === undefined))
      throw new CorrectableToolInput("Give at least one printed value to compare: estimate (an odds ratio), statistic (χ²) or p");
    const op = OP[String(values.comparison ?? "=")];
    if (!op) throw new CorrectableToolInput("comparison must be =, < or >");
    const opt = (name: string) => values[name] === undefined ? undefined : take(name, values[name]);
    check = twoByTwo(e1, t1, e2, t2, { estimate: opt("estimate"), lower: opt("lower"), upper: opt("upper"), statistic: opt("statistic"),
      p: values.p === undefined ? undefined : { op, p: take("p", values.p) } });
  } else {
    const share = (name: string) => { const p = take(name, values[name]); return p.value < 1 ? p.value : p.value / 100; };
    const [p1, p2, power, alpha] = ["percent1", "percent2", "power", "alpha"].map(share);
    const n = take("n", values.n);
    if (!(p1 > 0 && p1 < 1 && p2 > 0 && p2 < 1 && p1 !== p2)) throw new CorrectableToolInput("percent1 and percent2 must be two different proportions between 0 and 100%");
    if (!(power > 0 && power < 1 && alpha > 0 && alpha < 1)) throw new CorrectableToolInput("power and alpha must be between 0 and 100% (or 0 and 1)");
    if (!Number.isInteger(n.value) || n.value < 2) throw new CorrectableToolInput("n must be the whole number per group");
    check = powerTwoProportions(p1, p2, n.value, power, alpha);
  }
  const label = typeof request.label === "string" ? request.label.replace(/\s+/g, " ").trim().slice(0, 120) : "";
  return { id, kind, label, values: { ...values, ...(kind === "grim" || kind === "grimmer" ? { items } : {}) }, blocks: [...request.blocks], ...check };
}

/**
 * A 2×2 table from two groups' events and totals: the odds ratio (group 1 against group 2) with
 * Woolf's 95% interval, and Pearson's χ² with and without Yates's correction. Printed values agree
 * when they round from these: the estimate from the odds ratio, the statistic or p from either χ².
 * A printed interval is compared too, but other interval methods give other bounds, so it is only
 * noted. An adjusted estimate need not match the crude table, and the note says so.
 */
export function twoByTwo(e1: number, t1: number, e2: number, t2: number,
  printed: { estimate?: Printed; lower?: Printed; upper?: Printed; statistic?: Printed; p?: Reported }): { status: Status; computed: string; note: string | null } {
  let [a, b, c, d] = [e1, t1 - e1, e2, t2 - e2];
  const zero = [a, b, c, d].some(x => x === 0);
  const n = a + b + c + d, margins = (a + b) * (c + d) * (a + c) * (b + d);
  const chi = margins ? n * (a * d - b * c) ** 2 / margins : 0;
  const yates = margins ? n * Math.max(0, Math.abs(a * d - b * c) - n / 2) ** 2 / margins : 0;
  const [pChi, pYates] = [pValue.chi2(chi, 1), pValue.chi2(yates, 1)];
  if (zero) [a, b, c, d] = [a + 0.5, b + 0.5, c + 0.5, d + 0.5];
  const or = (a * d) / (b * c), se = Math.sqrt(1 / a + 1 / b + 1 / c + 1 / d);
  const [low, high] = [Math.exp(Math.log(or) - 1.959964 * se), Math.exp(Math.log(or) + 1.959964 * se)];
  const near = (x: number, p: Printed) => Math.abs(x - p.value) <= half(p) + EPS;
  const notes: string[] = [];
  let bad = false;
  if (printed.estimate && !near(or, printed.estimate)) { bad = true; notes.push(`printed odds ratio ${printed.estimate.text} is not the table's (an adjusted estimate need not match)`); }
  if ((printed.lower && !near(low, printed.lower)) || (printed.upper && !near(high, printed.upper)))
    notes.push("the printed interval differs from Woolf's (other interval methods and adjustment give other bounds)");
  if (printed.statistic && !near(chi, printed.statistic) && !near(yates, printed.statistic)) { bad = true; notes.push(`printed χ² ${printed.statistic.text} matches neither χ²`); }
  if (printed.p && !agrees([pChi, pChi], printed.p) && !agrees([pYates, pYates], printed.p)) { bad = true; notes.push(`printed p ${printed.p.op} ${printed.p.p.text} matches neither χ²`); }
  return { status: bad ? "inconsistent" : "consistent",
    computed: `OR ${fmt(or)} (95% CI ${fmt(low)}–${fmt(high)}, Woolf${zero ? ", 0.5 added to each cell" : ""}); χ² ${fmt(chi)}, p ${fmt(pChi)}; Yates χ² ${fmt(yates)}, p ${fmt(pYates)}`,
    note: notes.length ? notes.join("; ") : null };
}

/**
 * A stated sample size for comparing two proportions (two-sided, normal approximation without
 * continuity correction, as R's power.prop.test): the size the stated power needs, and the power
 * the stated size gives. More per group than needed (an allowance for drop-out) agrees.
 */
export function powerTwoProportions(p1: number, p2: number, n: number, power: number, alpha: number): { status: Status; computed: string; note: string | null } {
  const qu = normalQuantile(1 - alpha / 2), zb = normalQuantile(power), diff = Math.abs(p1 - p2);
  const pooled = Math.sqrt((p1 + p2) * (2 - p1 - p2) / 2), apart = Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2));
  const needed = ((qu * pooled + zb * apart) / diff) ** 2;
  const achieved = normalCdf((Math.sqrt(n) * diff - qu * pooled) / apart);
  const percent = (x: number) => `${Number((x * 100).toFixed(1))}%`;
  return { status: n >= Math.ceil(needed) ? "consistent" : "inconsistent",
    computed: `needs ${Math.ceil(needed)} per group for ${percent(power)} power; ${n} per group gives ${percent(achieved)}`,
    note: n >= Math.ceil(needed) ? null : "normal approximation without continuity correction; other methods need more" };
}

/** GRIM: some whole total over n × items must round to the printed mean. */
export function grim(mean: Printed, n: number, items = 1): { status: Status; computed: string; note: string | null } {
  const cells = n * items;
  if (cells >= 10 ** mean.decimals) return { status: "not_informative", computed: `n × items = ${cells} ≥ 10^${mean.decimals}`, note: "GRIM says nothing at this precision" };
  const h = half(mean), low = Math.ceil((mean.value - h) * cells - EPS), high = Math.floor((mean.value + h) * cells + EPS);
  if (low <= high) return { status: "consistent", computed: `${low}/${cells} = ${fmt(low / cells)}`, note: null };
  const near = Math.round(mean.value * cells);
  return { status: "inconsistent", computed: `nearest ${near}/${cells} = ${(near / cells).toFixed(mean.decimals)}`, note: "no whole total gives this mean" };
}

/** GRIMMER (single-item integer data): a whole sum of squares, of the total's parity, within the SD's rounding. */
export function grimmer(mean: Printed, sd: Printed, n: number): { status: Status; computed: string; note: string | null } {
  const first = grim(mean, n);
  if (first.status === "inconsistent") return first;
  if (n < 2) return { status: "not_informative", computed: "n < 2", note: null };
  const h = half(mean), low = Math.ceil((mean.value - h) * n - EPS), high = Math.floor((mean.value + h) * n + EPS);
  const sdLow = Math.max(sd.value - half(sd), 0), sdHigh = sd.value + half(sd);
  for (let total = low; total <= high; total++) {
    const ssLow = Math.ceil((n - 1) * sdLow ** 2 + total ** 2 / n - EPS), ssHigh = Math.floor((n - 1) * sdHigh ** 2 + total ** 2 / n + EPS);
    for (let ss = ssLow; ss <= ssHigh; ss++) if (((ss - total) % 2 + 2) % 2 === 0) return { status: "consistent", computed: `total ${total}, sum of squares ${ss}`, note: null };
  }
  return { status: "inconsistent", computed: `no whole sum of squares fits SD ${sd.text} with mean ${mean.text}, n ${n}`, note: "the SD is impossible for whole-number data" };
}

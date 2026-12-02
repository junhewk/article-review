/**
 * The numbers check, read by a person: summary() lists only the checks that did not agree (one
 * line each) and counts the rest; report() is the file with every check, its recomputation and
 * where it is printed. Everything shown is computed from printed numbers; no model text appears.
 */
import type { Calculation, Finding } from "../core/numbers.ts";
import { blocks, clip, flat, type Language, type Obj } from "./present.ts";

const LABELS = {
  ko: {
    title: "수치 점검", counts: (checked: number, bad: number, decision: number, calcs: number) =>
      `점검 ${checked}건 · 불일치 ${bad}건 · 유의성 판단 바뀜 ${decision}건 · 요청 계산 ${calcs}건`,
    none: "어긋난 수치 없음. 찾은 형식만 점검했으며, 수치가 모두 맞다는 뜻은 아닙니다.",
    more: (n: number) => `- 외 ${n}건 (파일 참조)`,
    unpaired: (n: number) => `점검하지 못함: 검정통계량 없이 적힌 p값 ${n}개`,
    tables: "표의 평균·합계 등은 numbers_calculate로 따로 점검합니다.",
    full: "전체(모든 점검, 다시 계산한 값, 원문 위치)",
    note: "인쇄된 숫자만으로 다시 계산했습니다. 불일치는 오타, 반올림, 단측 검정, 보정된 분석 등으로도 생기며 부정행위의 증거가 아닙니다.",
    found: "본문에서 찾은 수치", requested: "요청한 계산", notChecked: "점검하지 못한 것", limits: "한계",
    statuses: { consistent: "일치", inconsistent: "불일치", decision_error: "유의성 판단 바뀜", not_centred: "구간 중심 어긋남",
      not_informative: "판단 불가" } as Record<string, string>,
    kinds: { grim: "GRIM", grimmer: "GRIMMER", percent: "백분율", sum: "합계", test_p: "검정 p값", ratio_ci: "비율 신뢰구간",
      two_by_two: "2×2 표", power_two_proportions: "두 비율 검정력" } as Record<string, string>,
    phrases: [["(two-tailed)", "(양측)"], ["from the interval", "(신뢰구간 기준)"], ["centre", "중심"], ["nearest", "가장 가까운 값"],
      ["sum of squares", "제곱합"], ["sum", "합"], ["total", "합계"], ["estimate outside", "점추정이 구간 밖:"],
      ["interval not positive and ordered", "구간이 양수이거나 순서대로가 아님"], ["denominator is zero", "분모가 0"],
      ["degrees of freedom missing", "자유도 없음"], ["no whole sum of squares fits SD", "정수 제곱합이 맞지 않음: SD"], ["with mean", "평균"],
      ["0.5 added to each cell", "각 칸에 0.5를 더함"]] as Array<[string, string]>,
    patterns: [[/^needs (\d+) per group for ([\d.]+%) power; (\d+) per group gives ([\d.]+%)$/, "검정력 $2에 군당 $1명 필요; 군당 $3명이면 검정력 $4"]] as Array<[RegExp, string]>,
    notePatterns: [
      [/printed odds ratio (\S+) is not the table's \(an adjusted estimate need not match\)/g, "인쇄된 OR $1이 표에서 계산한 값과 다름 (보정 추정치라면 다를 수 있음)"],
      [/the printed interval differs from Woolf's \(other interval methods and adjustment give other bounds\)/g, "인쇄된 신뢰구간이 Woolf 구간과 다름 (다른 계산법이나 보정이면 다를 수 있음)"],
      [/printed χ² (\S+) matches neither χ²/g, "인쇄된 χ² $1이 어느 χ²와도 맞지 않음"],
      [/printed p ([<>=]) (\S+) matches neither χ²/g, "인쇄된 p $1 $2가 어느 χ²와도 맞지 않음"],
    ] as Array<[RegExp, string]>,
    notes: { "consistent if the test was one-tailed": "단측 검정이면 일치", "the p value disagrees with the interval": "p값이 신뢰구간과 맞지 않음",
      "not centred on the log scale; an exact or profile interval need not be": "로그 척도에서 중심이 맞지 않음 (정확·프로파일 구간이면 그럴 수 있음)",
      "the count exceeds its denominator": "분자가 분모보다 큼", "no whole total gives this mean": "어떤 정수 합으로도 이 평균이 나오지 않음",
      "the SD is impossible for whole-number data": "정수 자료로는 나올 수 없는 표준편차", "GRIM says nothing at this precision": "이 정밀도에서는 GRIM으로 판단할 수 없음",
      "normal approximation without continuity correction; other methods need more": "연속성 보정 없는 정규 근사 기준이며, 다른 방법은 더 많은 수가 필요함" } as Record<string, string>,
    limitLines: [
      "APA 형식(t(28) = 2.20, p = .036 등)과 흔한 표기만 찾습니다. 표에 흩어진 수치는 짝을 지을 수 없어 요청 계산으로 점검합니다.",
      "p값은 양측 검정으로 계산하고, 통계량의 반올림 범위를 허용합니다. 비율 척도 신뢰구간은 95%로 가정합니다.",
      "GRIM·GRIMMER는 정수 자료(개수, 리커트 문항)에만 맞고, 문항 수를 모르면 판단을 그르칠 수 있습니다.",
    ],
  },
  en: {
    title: "Numbers check", counts: (checked: number, bad: number, decision: number, calcs: number) =>
      `${checked} checked · ${bad} inconsistent · ${decision} changing significance · ${calcs} calculation${calcs === 1 ? "" : "s"}`,
    none: "Nothing disagreed. Only the forms found were checked; this does not show every number is right.",
    more: (n: number) => `- ${n} more (see the file)`,
    unpaired: (n: number) => `Not checked: ${n} p value${n === 1 ? "" : "s"} printed without a test statistic`,
    tables: "Means, totals and other table values are checked one by one with numbers_calculate.",
    full: "Full report (every check, its recomputation and where it is printed)",
    note: "Recomputed from the printed numbers only. A mismatch can come from a typo, rounding, a one-tailed test or an adjusted analysis; it is not evidence of misconduct.",
    found: "Found in the text", requested: "Requested calculations", notChecked: "Not checked", limits: "Limits",
    statuses: { consistent: "consistent", inconsistent: "inconsistent", decision_error: "changes significance at .05", not_centred: "off-centre interval",
      not_informative: "not informative" } as Record<string, string>,
    kinds: { grim: "GRIM", grimmer: "GRIMMER", percent: "percentage", sum: "sum", test_p: "test p value", ratio_ci: "ratio interval",
      two_by_two: "2×2 table", power_two_proportions: "power, two proportions" } as Record<string, string>,
    phrases: [] as Array<[string, string]>,
    patterns: [] as Array<[RegExp, string]>,
    notePatterns: [] as Array<[RegExp, string]>,
    notes: {} as Record<string, string>,
    limitLines: [
      "Finds APA-style results (t(28) = 2.20, p = .036) and common forms only. Numbers spread across a table cannot be paired; check them with requested calculations.",
      "p values are two-tailed and allow for the statistic's rounding. Ratio intervals are taken as 95%.",
      "GRIM and GRIMMER fit whole-number data only (counts, Likert items); an unknown number of items can mislead them.",
    ],
  },
};
type Labels = (typeof LABELS)["ko"];
const SHOWN = 10;
const BAD = new Set(["inconsistent", "decision_error", "not_centred"]);

const say = (t: Labels, text: string) => t.phrases.reduce((s, [en, ko]) => s.split(en).join(ko),
  t.patterns.reduce((s, [pattern, ko]) => s.replace(pattern, ko), text));
const noteOf = (t: Labels, note: string | null) => note ? t.notes[note] ?? t.notePatterns.reduce((s, [pattern, ko]) => s.replace(pattern, ko), note) : null;
const valuesOf = (c: Calculation) => Object.entries(c.values).filter(([k]) => k !== "items" || c.values.items !== 1)
  .map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(" + ") : v}`).join(" · ");

function findingLine(t: Labels, f: Finding): string {
  const note = noteOf(t, f.note);
  return `${f.id} [${f.locator}] ${clip(f.quote, 60)} → ${say(t, f.computed)} · ${t.statuses[f.status]}${note ? ` (${note})` : ""}`;
}
function calculationLine(t: Labels, c: Calculation): string {
  const note = noteOf(t, c.note);
  return `${c.id} ${t.kinds[c.kind] ?? c.kind}${c.label ? ` (${clip(c.label, 40)})` : ""}: ${clip(valuesOf(c), 60)} → ${say(t, c.computed)} · ${t.statuses[c.status]}${note ? ` (${note})` : ""}`;
}

export function summary(state: Obj, language: Language, reportPath: string): string {
  const t = LABELS[language], findings: Finding[] = state.scan.findings, calcs: Calculation[] = state.calculations;
  const all = [...findings, ...calcs], bad = all.filter(x => BAD.has(x.status));
  const lines = [...findings.filter(f => BAD.has(f.status)).map(f => `- ${findingLine(t, f)}`),
    ...calcs.filter(c => BAD.has(c.status)).map(c => `- ${calculationLine(t, c)}`)];
  return blocks(
    `**${t.title}** (${t.counts(all.length, bad.length, all.filter(x => x.status === "decision_error").length, calcs.length)})`,
    lines.length ? (lines.length > SHOWN ? [...lines.slice(0, SHOWN), t.more(lines.length - SHOWN)] : lines) : t.none,
    [state.scan.unpairedP ? t.unpaired(state.scan.unpairedP) : null, t.tables],
    `${t.full}: ${reportPath}`);
}

export function report(state: Obj, language: Language, sourceName: string): string {
  const t = LABELS[language], findings: Finding[] = state.scan.findings, calcs: Calculation[] = state.calculations;
  const out = [`# ${t.title}: ${flat(sourceName)}`, "", t.note, ""];
  out.push(`## ${t.found}`, "", ...(findings.length ? findings.map(f => `- **${f.id}** [${t.statuses[f.status]}] ${flat(f.quote)} → ${say(t, f.computed)}`
    + `${f.note ? ` — ${noteOf(t, f.note)}` : ""} · ${f.locator} (${f.blockId})`) : ["-"]), "");
  if (calcs.length) out.push(`## ${t.requested}`, "", ...calcs.map(c => `- **${c.id}** ${t.kinds[c.kind] ?? c.kind}${c.label ? ` · ${flat(c.label)}` : ""} `
    + `[${t.statuses[c.status]}] ${valuesOf(c)} → ${say(t, c.computed)}${c.note ? ` — ${noteOf(t, c.note)}` : ""} · ${c.blocks.join(", ")}`), "");
  if (state.scan.unpairedP) out.push(`## ${t.notChecked}`, "", `- ${t.unpaired(state.scan.unpairedP)}`, "");
  out.push(`## ${t.limits}`, "", ...t.limitLines.map(l => `- ${l}`), "");
  return out.join("\n");
}

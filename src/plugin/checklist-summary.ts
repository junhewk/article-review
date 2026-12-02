/**
 * A reporting checklist, read by a person: summary() counts the items by status and lists those not
 * found (one line each); report() is the file with every item, its passages or note, and the
 * guideline's citation. Item topics are this project's short wording, in English in both languages,
 * as the official checklists are.
 */
import { checklistItems, type Guideline, type ItemRecord } from "../core/checklists.ts";
import { blocks, clip, flat, quoted, type Language, type Obj } from "./present.ts";

const LABELS = {
  ko: {
    title: "보고 지침 점검", counts: (n: number, found: number, missing: number, na: number, open: number) =>
      `항목 ${n}개 · 찾음 ${found} · 찾지 못함 ${missing} · 해당 없음 ${na} · 기록 전 ${open}`,
    allFound: "찾지 못한 항목 없음", more: (n: number) => `- 외 ${n}개 (파일 참조)`,
    notFound: "찾지 못함", notProof: "(찾지 못함은 보고되지 않았다는 뜻이 아닙니다. 공식 체크리스트 문구로 확인하세요.)",
    full: "전체(항목별 원문 구절, 메모, 지침 출처)",
    statuses: { found: "찾음", not_found: "찾지 못함", not_applicable: "해당 없음", open: "기록 전" } as Record<string, string>,
    lookFor: "찾을 것", source: "지침", licence: "이용 조건", declarations: "선언 항목",
    note: "항목 주제와 '찾을 것'은 이 도구의 짧은 표현이며 공식 문구가 아닙니다. 판단은 공식 체크리스트와 해설 논문을 따르세요.",
  },
  en: {
    title: "Reporting checklist", counts: (n: number, found: number, missing: number, na: number, open: number) =>
      `${n} items · found ${found} · not found ${missing} · not applicable ${na} · not yet recorded ${open}`,
    allFound: "No item recorded as not found", more: (n: number) => `- ${n} more (see the file)`,
    notFound: "not found", notProof: "(Not found does not mean not reported; check against the official checklist wording.)",
    full: "Full report (each item's source passages, notes and the guideline's source)",
    statuses: { found: "found", not_found: "not found", not_applicable: "not applicable", open: "not yet recorded" } as Record<string, string>,
    lookFor: "Look for", source: "Guideline", licence: "Terms", declarations: "Declarations",
    note: "Item topics and 'look for' lines are this tool's short wording, not the official text. The official checklist and its explanation paper govern.",
  },
};
const SHOWN = 12;

function counts(guideline: Guideline, records: Record<string, ItemRecord>) {
  const items = checklistItems(guideline), status = (id: string) => records[id]?.status ?? "open";
  const n = (s: string) => items.filter(i => status(i.id) === s).length;
  return { items, status, found: n("found"), missing: n("not_found"), na: n("not_applicable"), open: n("open") };
}

export function summary(guideline: Guideline, records: Record<string, ItemRecord>, language: Language, reportPath: string): string {
  const t = LABELS[language], c = counts(guideline, records);
  const missing = c.items.filter(i => c.status(i.id) === "not_found")
    .map(i => `- ${i.id} ${i.topic} → ${t.notFound}${records[i.id].note ? ` (${clip(records[i.id].note, 60)})` : ""}`);
  return blocks(`**${t.title}: ${guideline.title}** (${t.counts(c.items.length, c.found, c.missing, c.na, c.open)})`,
    missing.length ? [...(missing.length > SHOWN ? [...missing.slice(0, SHOWN), t.more(missing.length - SHOWN)] : missing), t.notProof] : t.allFound,
    `${t.full}: ${reportPath}`);
}

export function report(guideline: Guideline, records: Record<string, ItemRecord>, language: Language, sourceName: string): string {
  const t = LABELS[language], c = counts(guideline, records);
  const out = [`# ${t.title}: ${guideline.title} · ${flat(sourceName)}`, "", t.counts(c.items.length, c.found, c.missing, c.na, c.open), "",
    `- ${t.source}: ${guideline.citation}. ${guideline.url}`, `- ${t.licence}: ${guideline.licence}`, "", t.note, ""];
  let section = "";
  for (const item of c.items) {
    if (item.section !== section) { section = item.section; out.push(`## ${section === "Declarations" ? t.declarations : section}`, ""); }
    const record = records[item.id];
    out.push(`- **${item.id} ${item.topic}** [${t.statuses[c.status(item.id)]}]`, `  - ${t.lookFor}: ${item.ask}`);
    for (const e of record?.evidence ?? []) out.push(`  - ${quoted(e)}`);
    if (record?.note) out.push(`  - ${flat(record.note)}`);
  }
  return out.join("\n") + "\n";
}

export const progress = (guideline: Guideline, records: Record<string, ItemRecord>): Obj => {
  const c = counts(guideline, records);
  return { items: c.items.length, found: c.found, notFound: c.missing, notApplicable: c.na, notYetRecorded: c.open };
};

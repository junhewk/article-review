/**
 * Reference checks, read by a person: summary() names only what needs attention (format issues and
 * looked-up entries without a single matching record) and counts the rest; markdown() is the file
 * with every entry, its records and the limits. Everything shown comes from the source or a record;
 * no model text appears here.
 */
import { blocks, clip, flat, shortRef, type Language, type Obj } from "./present.ts";
import { RETRACTION_WATCH_CREDIT, type Notice } from "../core/update-notices.ts";

const LABELS = {
  ko: {
    title: "참고문헌 점검", references: (n: number) => `${n}개`, style: "인용 방식", confidence: "파싱 신뢰도",
    noIssues: "형식 문제 없음", issues: (n: number) => `형식 문제 ${n}건`, warnings: "주의",
    more: (n: number) => `- 외 ${n}건 (파일 참조)`,
    lookups: (n: number) => `서지 조회 ${n}개`, noLookups: (n: number) => `서지 조회 전 (항목 ${n}개)`,
    full: "전체(항목 원문, 조회 기록, 한계)", format: "형식과 일관성", records: "서지 기록", limits: "한계", record: "기록",
    differs: "다른 필드", provisional: "경계 미확인", notProof: "기록이 없다고 해서 존재하지 않는다는 뜻은 아님",
    notices: (n: number) => `철회·우려·정정 기록 ${n}건`, noticeHeading: "철회·우려·정정",
    noticeCoverage: (looked: number, total: number) => `(조회한 항목 ${looked}/${total}개에서만 확인)`,
    noticeKinds: { retraction: "철회", concern: "우려 표명", correction: "정정" } as Record<string, string>,
    noticeTypes: { partial_retraction: "부분 철회", withdrawal: "철회(취하)", removal: "삭제", erratum: "정오표", addendum: "추록",
      clarification: "해명" } as Record<string, string>,
    noticeSelf: (kind: string) => `기록 자체가 ${kind} 공지`, noticeOf: "대상", notice: "공지",
    sources: { publisher: "출판사", "retraction-watch": "Retraction Watch", openalex: "OpenAlex", crossref: "Crossref" } as Record<string, string>,
    credit: "철회 자료: Crossref (Retraction Watch Database 포함, The Center for Scientific Integrity).",
    styles: { numbered: "번호식", author_year: "저자-연도", notes: "각주식", unknown: "불명" } as Record<string, string>,
    levels: { high: "높음", medium: "보통", low: "낮음" } as Record<string, string>,
    statuses: { matching_record: "일치", metadata_difference: "필드 차이", candidate_only: "후보만", ambiguous: "여럿 일치",
      unresolved: "미확인", not_checked: "조회 안 함" } as Record<string, string>,
    fields: { author_name: "저자명", first_author: "첫 저자", year: "연도" } as Record<string, string>,
    kinds: { citation_without_reference: "본문 인용에 해당하는 항목 없음", uncited_reference: "본문에서 인용되지 않은 항목",
      duplicate_reference_number: "참고문헌 번호 중복", reference_numbering_gap: "참고문헌 번호 누락", duplicate_author_year_key: "저자-연도 키 중복",
      malformed_doi: "DOI 형식 오류", duplicate_reference: "중복 항목", duplicate_doi: "DOI 중복", unresolved_note: "인용 문헌을 특정할 수 없는 각주",
      citation_without_note: "각주 내용 없음", duplicate_note_label: "각주 번호 중복" } as Record<string, string>,
    /** Fixed kernel sentences, by their opening words. */
    sentences: [
      ["No bibliography heading was detected", "참고문헌 제목을 찾지 못해 인용과 항목을 연결하지 못했습니다."],
      ["The bibliography heading was detected but no reference", "참고문헌 제목은 있지만 그 뒤에 항목이 없습니다."],
      ["Cited works were read from notes", "인용 문헌을 각주에서 읽었습니다. 약식 인용과 Ibid.가 어떻게 연결됐는지 확인하세요."],
      ["Citation style or bibliography entries could not be parsed", "인용 방식이나 항목을 안정적으로 파싱하지 못했습니다. 문제가 없다는 뜻이 아닙니다."],
      ["Bibliography paragraphs are provisional entries", "참고문헌 문단을 잠정 항목으로 나눴습니다. 항목 경계를 확인하세요."],
      ["Parsing may be incomplete", "파싱이 불완전할 수 있습니다. 짝이 없는 인용은 직접 확인해야 합니다."],
      ["Checks numbering, detected links", "번호, 감지된 연결, 중복, DOI 형식을 점검합니다. 학술지별 양식이나 원문의 사실은 점검하지 않습니다."],
      ["A matching bibliographic record is not proof", "서지 기록이 일치해도 원문 내용이나 인용의 실질적 뒷받침을 증명하지 않습니다."],
      ["Missing, failed, ambiguous and unindexed records", "기록이 없거나, 조회가 실패했거나, 모호하거나, 색인되지 않은 항목은 미확인일 뿐 조작되거나 존재하지 않는다는 증거가 아닙니다."],
      ["Reading this report makes no lookup", "보고서를 읽는 것만으로는 조회하지 않습니다. 조회는 항목으로 만든 URL에 한 번씩 따로 요청합니다."],
      ["The bibliography was found by the form of its entries", "참고문헌 제목 없이 항목의 형식으로 찾은 참고문헌입니다. 시작 위치를 확인하세요."],
      ["The bibliography's place was set by the agent", "참고문헌 위치는 에이전트가 정했습니다."],
      ["Retractions, expressions of concern and corrections are read", "철회·우려 표명·정정은 조회한 기록에서만 읽습니다. 조회하지 않은 항목이나 공지가 없는 기록도 실제로는 철회됐을 수 있습니다."],
    ] as Array<[string, string]>,
  },
  en: {
    title: "Reference check", references: (n: number) => `${n} reference${n === 1 ? "" : "s"}`, style: "citation style", confidence: "parse confidence",
    noIssues: "No format issues", issues: (n: number) => `${n} format issue${n === 1 ? "" : "s"}`, warnings: "Warnings",
    more: (n: number) => `- ${n} more (see the file)`,
    lookups: (n: number) => `${n} looked up`, noLookups: (n: number) => `No lookups yet (${n} entries)`,
    full: "Full report (entry text, lookups, limits)", format: "Format and consistency", records: "Bibliographic records", limits: "Limits", record: "record",
    differs: "differs", provisional: "boundary unverified", notProof: "a missing record is not proof the work does not exist",
    notices: (n: number) => `${n} retraction, concern or correction notice${n === 1 ? "" : "s"}`, noticeHeading: "Retractions, concerns and corrections",
    noticeCoverage: (looked: number, total: number) => `(checked only in the ${looked} of ${total} entries looked up)`,
    noticeKinds: { retraction: "retraction", concern: "expression of concern", correction: "correction" } as Record<string, string>,
    noticeTypes: { partial_retraction: "partial retraction", withdrawal: "withdrawal", removal: "removal", erratum: "erratum", addendum: "addendum",
      clarification: "clarification" } as Record<string, string>,
    noticeSelf: (kind: string) => `the record is itself a ${kind} notice`, noticeOf: "about", notice: "notice",
    sources: { publisher: "publisher", "retraction-watch": "Retraction Watch", openalex: "OpenAlex", crossref: "Crossref" } as Record<string, string>,
    credit: RETRACTION_WATCH_CREDIT,
    styles: { numbered: "numbered", author_year: "author–year", notes: "notes", unknown: "unknown" } as Record<string, string>,
    levels: { high: "high", medium: "medium", low: "low" } as Record<string, string>,
    statuses: { matching_record: "matching", metadata_difference: "field difference", candidate_only: "candidate only", ambiguous: "ambiguous",
      unresolved: "unresolved", not_checked: "not checked" } as Record<string, string>,
    fields: { author_name: "author name", first_author: "first author", year: "year" } as Record<string, string>,
    kinds: {} as Record<string, string>,
    sentences: [] as Array<[string, string]>,
  },
};
type Labels = (typeof LABELS)["ko"];

const sentence = (t: Labels, text: string) => t.sentences.find(([start]) => text.startsWith(start))?.[1] ?? flat(text);
/** The screen lists at most this many lines per block; the file has them all. */
const SHOWN = 8;
const capped = (t: Labels, lines: string[]) => lines.length > SHOWN ? [...lines.slice(0, SHOWN), t.more(lines.length - SHOWN)] : lines;
const STATUS_ORDER = ["matching_record", "metadata_difference", "candidate_only", "ambiguous", "unresolved"];

function issueLine(t: Labels, issue: Obj): string {
  const subject = issue.citation_key ?? issue.reference_key ?? issue.reference_id ?? issue.doi;
  const label = t.kinds[issue.kind];
  if (!label) return flat(issue.message ?? issue.kind);
  return subject ? `${label}: ${shortRef(subject)}` : `${label} (${flat(issue.message)})`;
}

/** One notice: its kind, then where it came from, when, and the notice's DOI (or the work a notice record is about). */
function noticeText(t: Labels, n: Notice): string {
  const kind = t.noticeTypes[n.type] ?? t.noticeKinds[n.kind] ?? n.type;
  const detail = [n.sources.map(s => t.sources[s] ?? s).join(", "), n.date, n.doi ? `${n.self ? t.noticeOf : t.notice} ${n.doi}` : null].filter(Boolean).join(" · ");
  return `${n.self ? t.noticeSelf(kind) : kind}${detail ? ` (${detail})` : ""}`;
}
const flagged = (entries: Obj[]) => entries.flatMap(e => (e.notices ?? []).map((n: Notice) => ({ entry: e, notice: n })));

function differences(t: Labels, entry: Obj): string {
  const fields = [...new Set(entry.candidates.flatMap((c: Obj) => c.fieldDifferences ?? []))] as string[];
  return fields.length ? ` (${fields.map(f => t.fields[f] ?? f).join(", ")})` : "";
}

export function summary(report: Obj, language: Language, reportPath: string): string {
  const t = LABELS[language], m = report.mechanical, entries: Obj[] = report.basic.entries;
  const looked = entries.filter(e => e.status !== "not_checked");
  const counts = STATUS_ORDER.map(s => [s, looked.filter(e => e.status === s).length] as const).filter(([, n]) => n);
  const attention = looked.filter(e => e.status !== "matching_record");
  const notices = flagged(entries);
  return blocks(
    `**${t.title}** (${t.references(m.referenceCount)} · ${t.style} ${t.styles[m.citationStyle] ?? m.citationStyle} · `
      + `${t.confidence} ${t.levels[m.parseConfidence] ?? m.parseConfidence})`,
    notices.length ? [t.notices(notices.length),
      ...capped(t, notices.map(({ entry, notice }) => `- ${shortRef(entry.referenceId)} ${noticeText(t, notice)}: ${clip(entry.text, 50)}`)),
      ...(looked.length < entries.length ? [t.noticeCoverage(looked.length, entries.length)] : [])] : null,
    m.warnings.length ? [`${t.warnings}`, ...m.warnings.map((w: string) => `- ${sentence(t, w)}`)] : null,
    m.issues.length ? [t.issues(m.issues.length), ...capped(t, m.issues.map((i: Obj) => `- ${issueLine(t, i)}`))] : t.noIssues,
    looked.length
      ? [`${t.lookups(looked.length)}: ${counts.map(([s, n]) => `${t.statuses[s]} ${n}`).join(" · ")}`,
        ...capped(t, attention.map(e => `- ${shortRef(e.referenceId)} ${t.statuses[e.status]}${differences(t, e)}: ${clip(e.text, 60)}`)),
        ...(attention.some(e => ["unresolved", "candidate_only"].includes(e.status)) ? [`(${t.notProof})`] : [])]
      : t.noLookups(entries.length),
    `${t.full}: ${reportPath}`);
}

export function markdown(report: Obj, sourceName: string, language: Language): string {
  const t = LABELS[language], m = report.mechanical;
  const out = [`# ${t.title}: ${flat(sourceName)}`, "",
    `${t.references(m.referenceCount)} · ${t.style} ${t.styles[m.citationStyle] ?? m.citationStyle} · ${t.confidence} ${t.levels[m.parseConfidence] ?? m.parseConfidence}`, ""];
  if (m.warnings.length) out.push(`## ${t.warnings}`, "", ...m.warnings.map((w: string) => `- ${sentence(t, w)}`), "");
  out.push(`## ${t.format}`, "", ...(m.issues.length ? m.issues.map((i: Obj) => `- ${issueLine(t, i)}`) : [t.noIssues]), "");
  const notices = flagged(report.basic.entries);
  if (notices.length) out.push(`## ${t.noticeHeading}`, "",
    ...notices.map(({ entry, notice }) => `- ${shortRef(entry.referenceId)} ${noticeText(t, notice)}: ${flat(entry.text)}`), "");
  out.push(`## ${t.records}`, "");
  for (const e of report.basic.entries) {
    out.push(`- **${shortRef(e.referenceId)}** [${t.statuses[e.status] ?? e.status}${differences(t, e)}${e.boundaryUnverified ? ` · ${t.provisional}` : ""}] ${flat(e.text)}`);
    for (const n of e.notices ?? []) out.push(`  - ${noticeText(t, n)}`);
    const best = [...e.candidates].sort((a: Obj, b: Obj) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status))[0];
    if (best) out.push(`  - ${t.record}: ${flat(best.title)}${best.year ? ` (${best.year})` : ""}${best.doi ? ` · doi:${best.doi}` : ""} · ${best.provider}`);
  }
  out.push("", `## ${t.limits}`, "", ...[...m.limits, ...report.basic.limits].map((l: string) => `- ${sentence(t, l)}`), "");
  if (notices.some(({ notice }) => notice.sources.includes("retraction-watch"))) out.push(t.credit, "");
  return out.join("\n");
}

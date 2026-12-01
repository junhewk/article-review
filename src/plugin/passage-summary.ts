/**
 * Section and methodology review, read by a person: summary() is one line per candidate for the
 * conversation; report() is the file with each candidate's question, reason, labels and passages.
 * Labels are the model's classifications, shown in the review's language; nothing here judges them.
 */
import { METHODOLOGY_PROFILES } from "../core/methodology-profiles.ts";
import { blocks, clip, flat, quoted, type Language, type Obj } from "./present.ts";

export type ReviewView = { kind: "section" | "methodology"; profile: string; language: Language };

const LABELS = {
  ko: {
    section: "구간 검토", methodology: "방법론 검토", none: "후보 없음. 빈 결과가 문제가 없다는 뜻은 아닙니다.",
    progress: (done: number, total: number, n: number) => `단위 ${total}개 중 ${done}개 완료 · 후보 ${n}개`,
    full: "전체(질문, 이유, 중요성, 저자 답변, 원문 구절)",
    note: "모델이 제안한 질문입니다. 라벨은 모델의 분류이며 결함을 확인한 것이 아닙니다.",
    candidates: "후보", units: "단위", question: "질문", reason: "이유", impact: "중요성", authorAnswer: "가장 강한 저자 답변",
    consequence: "방법 결과", limits: "한계", labels: "라벨", target: "대상", evidence: "근거", methodEvidence: "방법 근거",
    counterEvidence: "반대 근거", linked: "연결된 구절", complete: "완료", incomplete: "미완료", attempts: "시도", version: "버전",
    duplicate: "같은 근거의 이전 후보", unreadGap: "읽지 않은 범위가 남은 보고 누락", owner: "담당",
    kinds: { inconsistency: "불일치", concept_shift: "개념 이동", scope_shift: "범위 이동", local_inference: "추론 비약", ambiguity: "모호성",
      methodological_concern: "방법론 우려", reporting_gap: "보고 누락", not_assessable: "평가 불가" } as Record<string, string>,
    support: { explicit_textual_difference: "명시적 차이", unlicensed_inference: "근거 없는 추론", interpretation_only: "해석 문제",
      external_or_data_judgment: "외부·자료 판단", manuscript_methodology: "원고의 방법" } as Record<string, string>,
    answer: { does_not_answer: "저자 답 없음", answers: "저자가 답함", uncertain: "저자 답 불확실" } as Record<string, string>,
    roles: { restates: "재진술", "relies-on": "의존", contradicts: "상충", answers: "답변" } as Record<string, string>,
    owners: { section_review: "구간 검토", citation_review: "인용 대조", unresolved: "미정" } as Record<string, string>,
    profiles: { quantitative: "양적 연구", "qualitative-study": "질적 연구", "systematic-review": "체계적 문헌고찰",
      "scoping-review": "주제범위 문헌고찰", "narrative-review": "서술적 문헌고찰" } as Record<string, string>,
    criteria: { population: "대상·표본", design: "설계", analysis: "분석", interpretation: "해석", consistency: "일관성", scope: "범위",
      disclosures: "공개", approach: "접근법", participants: "참여자", reflexivity: "성찰성", generation: "자료 생성",
      quality_practices: "질 관리", question: "연구 질문", protocol: "프로토콜", search: "검색", selection: "선정", appraisal: "질 평가",
      synthesis: "종합", charting: "자료 정리", purpose: "목적", content: "내용", evidence: "근거" } as Record<string, string>,
    criterion: "기준", unit: "단위",
  },
  en: {
    section: "Section review", methodology: "Methodology review", none: "No candidates. An empty review does not show the text is free of problems.",
    progress: (done: number, total: number, n: number) => `${done} of ${total} units complete · ${n} candidate${n === 1 ? "" : "s"}`,
    full: "Full report (questions, reasons, impact, author answers, source passages)",
    note: "Model-proposed questions. Labels are the model's own classifications; nothing here certifies a defect.",
    candidates: "Candidates", units: "Units", question: "Question", reason: "Reason", impact: "Why it matters", authorAnswer: "Strongest author answer",
    consequence: "Method consequence", limits: "Limits", labels: "Labels", target: "Target", evidence: "Evidence", methodEvidence: "Method evidence",
    counterEvidence: "Counterevidence", linked: "Linked passages", complete: "complete", incomplete: "not complete", attempts: "attempts", version: "version",
    duplicate: "earlier candidate on the same grounds", unreadGap: "reporting gap with unread ranges", owner: "owner",
    kinds: { inconsistency: "inconsistency", concept_shift: "concept shift", scope_shift: "scope shift", local_inference: "local inference", ambiguity: "ambiguity",
      methodological_concern: "methodological concern", reporting_gap: "reporting gap", not_assessable: "not assessable" } as Record<string, string>,
    support: { explicit_textual_difference: "explicit difference", unlicensed_inference: "unlicensed inference", interpretation_only: "interpretation",
      external_or_data_judgment: "external or data judgment", manuscript_methodology: "manuscript methodology" } as Record<string, string>,
    answer: { does_not_answer: "author does not answer", answers: "author answers", uncertain: "author answer uncertain" } as Record<string, string>,
    roles: { restates: "restates", "relies-on": "relies on", contradicts: "contradicts", answers: "answers" } as Record<string, string>,
    owners: { section_review: "section review", citation_review: "citation check", unresolved: "unresolved" } as Record<string, string>,
    profiles: Object.fromEntries(Object.entries(METHODOLOGY_PROFILES).map(([k, p]) => [k, (p as Obj).title])) as Record<string, string>,
    criteria: { population: "population", design: "design", analysis: "analysis", interpretation: "interpretation", consistency: "consistency",
      scope: "scope", disclosures: "disclosures", approach: "approach", participants: "participants", reflexivity: "reflexivity",
      generation: "data generation", quality_practices: "quality practices", question: "question", protocol: "protocol", search: "search",
      selection: "selection", appraisal: "appraisal", synthesis: "synthesis", charting: "charting", purpose: "purpose", content: "content",
      evidence: "evidence" } as Record<string, string>,
    criterion: "criterion", unit: "unit",
  },
};
type Labels = (typeof LABELS)["ko"];

/** The latest version of each candidate, in unit order. */
export function latestCandidates(state: Obj): Obj[] {
  const byId = new Map<string, Obj>();
  for (const c of state.candidates ?? []) byId.set(c.id, c);
  const order = new Map((state.units ?? []).map((u: Obj, i: number) => [u.id, i]));
  return [...byId.values()].sort((a, b) => Number(order.get(a.unitId) ?? 0) - Number(order.get(b.unitId) ?? 0));
}

/** The titles the host gives units without a heading of their own (passage-review.ts). */
const HOST_TITLES: Record<string, { ko: string; en: string }> = {
  "본문": { ko: "본문", en: "Body" }, "각주": { ko: "각주", en: "Notes" }, "초록": { ko: "초록", en: "Abstract" } };
/** A unit's heading; headings repeat across units, so the screen also gives its number. */
const unitName = (state: Obj, unitId: string, language: Language) => {
  const unit = (state.units ?? []).find((u: Obj) => u.id === unitId);
  return clip(HOST_TITLES[unit?.title]?.[language] ?? unit?.title ?? unitId, 24);
};
const unitTag = (state: Obj, unitId: string, t: Labels, language: Language) =>
  `${t.unit} ${(state.units ?? []).findIndex((u: Obj) => u.id === unitId) + 1} · ${unitName(state, unitId, language)}`;
const completed = (state: Obj, unitId: string) => (state.attempts ?? []).some((a: Obj) => a.unitId === unitId && a.status === "complete");
const kindOf = (t: Labels, value: unknown) => t.kinds[String(value)] ?? String(value);

function title(review: ReviewView, t: Labels) {
  return review.kind === "section" ? t.section : `${t.methodology}: ${t.profiles[review.profile] ?? review.profile}`;
}
function progress(state: Obj, t: Labels) {
  const units: Obj[] = state.units ?? [];
  return t.progress(units.filter(u => completed(state, u.id)).length, units.length, latestCandidates(state).length);
}

/** The labels a reader sees first: section → kind and support; methodology → criterion and kind. */
function headLabels(c: Obj, review: ReviewView, t: Labels): string[] {
  return review.kind === "methodology"
    ? [c.criterionId && `${t.criterion}: ${t.criteria[c.criterionId] ?? c.criterionId}`, kindOf(t, c.kind)].filter(Boolean)
    : [kindOf(t, c.kind), c.support && (t.support[c.support] ?? c.support)].filter(Boolean);
}
const head = (c: Obj, state: Obj, review: ReviewView, t: Labels) =>
  `${c.id}. [${unitTag(state, c.unitId, t, review.language)}] ${flat(c.title)} [${headLabels(c, review, t).join(" · ")}]`;

export function summary(review: ReviewView, state: Obj, reportPath: string): string {
  const t = LABELS[review.language];
  const candidates = latestCandidates(state);
  return blocks(`**${title(review, t)}** (${progress(state, t)})`,
    candidates.length ? candidates.map(c => `- ${head(c, state, review, t)}`) : t.none,
    `${t.full}: ${reportPath}`);
}

export function report(review: ReviewView, state: Obj, sourceName: string): string {
  const t = LABELS[review.language];
  const candidates = latestCandidates(state);
  const out = [`# ${title(review, t)}: ${flat(sourceName)}`, "", t.note, "", progress(state, t), "", `## ${t.candidates}`, ""];
  if (!candidates.length) out.push(t.none, "");
  for (const c of candidates) {
    const field = (label: string, value: unknown) => value ? [`  - ${label}: ${flat(value)}`] : [];
    const passages = (label: string, list: Obj[] | undefined) => list?.length
      ? [`  - ${label}`, ...list.map(q => `    - ${quoted(q)}`)] : [];
    const more = [
      c.support && t.support[c.support] && review.kind === "methodology" ? t.support[c.support] : null,
      c.authorAnswerStatus && t.answer[c.authorAnswerStatus],
      c.ownership?.owner && `${t.owner}: ${t.owners[c.ownership.owner] ?? c.ownership.owner}`,
      c.publicationReview?.possibleDuplicateOf?.length && `${t.duplicate}: ${c.publicationReview.possibleDuplicateOf.join(", ")}`,
      (c.publicationReview?.holds ?? []).includes("reporting_gap_incomplete_reading") && t.unreadGap,
      c.version > 1 && `${t.version} ${c.version}`,
    ].filter(Boolean);
    const evidence = (c.evidence ?? []).filter((e: Obj) => e.selectionId !== c.target?.selectionId);
    const links = (state.updates ?? []).filter((u: Obj) => u.candidateId === c.id);
    out.push(`- **${head(c, state, review, t)}**`,
      ...field(t.question, c.question), ...field(t.reason, c.reason), ...field(t.impact, c.impact),
      ...field(t.authorAnswer, c.authorAnswer), ...field(t.consequence, c.methodConsequence),
      ...(more.length ? [`  - ${t.labels}: ${more.join(" · ")}`] : []),
      ...(c.target ? [`  - ${t.target}: ${quoted(c.target)}`] : []),
      ...passages(t.evidence, evidence), ...passages(t.methodEvidence, c.methodEvidence), ...passages(t.counterEvidence, c.counterEvidence),
      ...(c.limitsProvided ? field(t.limits, c.limits) : []),
      ...(links.length ? [`  - ${t.linked}`, ...links.flatMap((u: Obj) => [`    - ${t.roles[u.role] ?? u.role}: ${flat(u.note)}`,
        ...(u.evidence ?? []).map((e: Obj) => `      - ${quoted(e)}`)])] : []),
      "");
  }
  out.push(`## ${t.units}`, "");
  (state.units ?? []).forEach((u: Obj, i: number) => {
    const attempts = (state.attempts ?? []).filter((a: Obj) => a.unitId === u.id).length;
    const ids = candidates.filter(c => c.unitId === u.id).map(c => c.id);
    out.push(`${i + 1}. ${unitName(state, u.id, review.language)}: ${completed(state, u.id) ? t.complete : t.incomplete} · ${t.attempts} ${attempts}`
      + `${ids.length ? ` · ${ids.join(", ")}` : ""} (${u.id})`);
  });
  return out.join("\n") + "\n";
}

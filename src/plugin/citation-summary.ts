/**
 * Citation check, read by a person: summary() is one line per citing link for the conversation;
 * report() is the file with each link's claim, latest comparison, components and passages. Verdicts
 * are the model's judgments on the passages it read; nothing here certifies them.
 */
import { blocks, clip, flat, quoted, shortRef, type Language, type Obj } from "./present.ts";

const LABELS = {
  ko: {
    title: "인용 대조", none: "아직 연결된 인용이 없습니다.", indexing: "색인 진행 중: 인용 주장과 문헌을 연결하는 단계입니다.",
    counts: (links: number, assessed: number, unchecked: number, deferred: number, lookups: number) =>
      `링크 ${links}개 · 비교 ${assessed} · 확인하지 않음 ${unchecked} · 보류 ${deferred} · 조회 ${lookups}회`,
    full: "전체(주장, 비교 이유, 요소별 근거, 원문 구절)", waiting: "확인 대기",
    note: "실험 기능. 비교는 실제로 읽은 구절에만 기댑니다. 없거나 구하지 못한 원문은 상충이 아니며, 질문은 제안일 뿐 결론이 아닙니다.",
    job: "작업", claim: "주장", question: "질문", noQuestion: "질문 없음", reason: "이유", limits: "한계", labels: "라벨", components: "요소",
    earlier: (n: number) => `이전 비교 ${n}개`, hasQuestion: "질문 있음", modelMeaning: "원고 해석에 기댐", stale: "출처 바뀜",
    unchecked: "확인하지 않음", deferred: "보류", notAssessed: "비교 전", notPrepared: "준비 전",
    statuses: { running: "진행 중", awaiting_user: "확인 대기", complete: "완료", stopped: "중단", failed: "실패" } as Record<string, string>,
    verdicts: { supported: "지지", partial: "부분 지지", contradicted: "상충", unresolved: "미해결" } as Record<string, string>,
    checkpoints: { identity: "문헌 신원 선택", materials: "원문 자료 필요" } as Record<string, string>,
    noticeKinds: { retraction: "철회됨", concern: "우려 표명", correction: "정정 있음" } as Record<string, string>,
  },
  en: {
    title: "Citation check", none: "No citing links yet.", indexing: "Indexing: linking citing claims to references.",
    counts: (links: number, assessed: number, unchecked: number, deferred: number, lookups: number) =>
      `${links} link${links === 1 ? "" : "s"} · ${assessed} compared · ${unchecked} unchecked · ${deferred} deferred · ${lookups} lookup${lookups === 1 ? "" : "s"}`,
    full: "Full report (claims, reasons, component evidence, source passages)", waiting: "Waiting for you",
    note: "Experimental. Each comparison rests only on passages actually read; missing or unobtained text is not a contradiction, and a question is a proposal, not a finding.",
    job: "Job", claim: "Claim", question: "Question", noQuestion: "No question", reason: "Reason", limits: "Limits", labels: "Labels", components: "Components",
    earlier: (n: number) => `${n} earlier comparison${n === 1 ? "" : "s"}`, hasQuestion: "question", modelMeaning: "rests on a model-resolved manuscript meaning",
    stale: "sources changed since", unchecked: "unchecked", deferred: "deferred", notAssessed: "not compared yet", notPrepared: "not prepared yet",
    statuses: { running: "running", awaiting_user: "waiting for you", complete: "complete", stopped: "stopped", failed: "failed" } as Record<string, string>,
    verdicts: { supported: "supported", partial: "partial", contradicted: "contradicted", unresolved: "unresolved" } as Record<string, string>,
    checkpoints: { identity: "choose the cited work", materials: "source text needed" } as Record<string, string>,
    noticeKinds: { retraction: "retracted", concern: "expression of concern", correction: "corrected" } as Record<string, string>,
  },
};
type Labels = (typeof LABELS)["ko"];

export const currentJob = (state: Obj, jobId: string | null) => (state.jobs ?? []).find((j: Obj) => j.id === jobId) ?? (state.jobs ?? []).at(-1);
const refs = (link: Obj) => `[${(link.referenceIds ?? []).map(shortRef).join(", ")}]`;
const assessments = (job: Obj, link: Obj) => (job.assessments ?? []).filter((a: Obj) => a.linkId === link.id);

function outcome(job: Obj, link: Obj, t: Labels): string {
  const unchecked = job.uncheckedLinks?.find((u: Obj) => u.linkId === link.id);
  if (unchecked) return `${t.unchecked}: ${clip(unchecked.reason, 40)}`;
  if ((job.deferredLinks ?? []).includes(link.id)) return t.deferred;
  const latest = assessments(job, link).at(-1);
  if (!latest) return (job.prepared ?? []).includes(link.id) ? t.notAssessed : t.notPrepared;
  return [t.verdicts[latest.verdict] ?? latest.verdict, latest.question && t.hasQuestion,
    latest.meaningReview?.status === "model_resolved" && t.modelMeaning, latest.stale && t.stale].filter(Boolean).join(" · ");
}
/** Notices on the records bound to the link's cited works (update-notices.ts): "R3 retracted". */
function notices(state: Obj, job: Obj, link: Obj, t: Labels): string[] {
  return (link.referenceIds ?? []).flatMap((rid: string) => {
    const id = job.bindings?.[rid]?.candidateId;
    const record = id && (state.lookups ?? []).flatMap((l: Obj) => l.candidates ?? []).find((c: Obj) => c.id === id);
    const kinds = [...new Set(((record?.notices ?? []) as Obj[]).filter(n => !n.self).map(n => n.kind))];
    return kinds.map(k => `${shortRef(rid)} ${t.noticeKinds[k] ?? k}`);
  });
}
const line = (state: Obj, job: Obj, link: Obj, t: Labels) =>
  `${link.id} ${refs(link)} “${clip(link.claim?.quote, 50)}” → ${[outcome(job, link, t), ...notices(state, job, link, t)].join(" · ")}`;

function progress(job: Obj, t: Labels) {
  const links: Obj[] = job.links ?? [];
  const assessed = links.filter(l => assessments(job, l).length).length;
  return `${t.statuses[job.status] ?? job.status} · ${t.counts(links.length, assessed, (job.uncheckedLinks ?? []).length,
    (job.deferredLinks ?? []).length, job.networkCount ?? 0)}`;
}
function checkpoint(job: Obj, t: Labels) {
  if (job.status !== "awaiting_user" || !job.checkpoint) return null;
  const cp = job.checkpoint;
  return `${t.waiting}: ${cp.linkId} ${t.checkpoints[cp.kind] ?? cp.kind}${cp.need ? `: ${clip(cp.need, 80)}` : ""}`;
}

export function summary(state: Obj, jobId: string | null, language: Language, reportPath: string): string {
  const t = LABELS[language], job = currentJob(state, jobId);
  if (!job) return blocks(`**${t.title}**`, t.none);
  const links: Obj[] = job.links ?? [];
  return blocks(`**${t.title}** (${progress(job, t)})`, !job.indexFinished ? t.indexing : null,
    links.length ? links.map(l => `- ${line(state, job, l, t)}`) : t.none, checkpoint(job, t), `${t.full}: ${reportPath}`);
}

export function report(state: Obj, jobId: string | null, language: Language, sourceName: string): string {
  const t = LABELS[language], job = currentJob(state, jobId);
  const out = [`# ${t.title}: ${flat(sourceName)}`, "", t.note, ""];
  if (!job) return out.join("\n") + "\n";
  out.push(`${t.job} ${job.id}: ${progress(job, t)}`, "");
  const waiting = checkpoint(job, t);
  if (waiting) out.push(waiting, "");
  if (!job.indexFinished) out.push(t.indexing, "");
  for (const link of job.links ?? []) {
    const list = assessments(job, link), latest = list.at(-1);
    out.push(`- **${line(state, job, link, t)}**`, `  - ${t.claim}: ${quoted(link.claim ?? {})}`);
    if (latest) {
      if (latest.question) out.push(`  - ${t.question}: ${flat(latest.question)}`);
      else if (latest.noQuestionReason) out.push(`  - ${t.noQuestion}: ${flat(latest.noQuestionReason)}`);
      out.push(`  - ${t.reason}: ${flat(latest.reason)}`, `  - ${t.limits}: ${flat(latest.limits)}`);
      if (list.length > 1) out.push(`  - ${t.labels}: ${t.earlier(list.length - 1)}`);
      if (latest.components?.length) {
        out.push(`  - ${t.components}`);
        for (const c of latest.components) {
          out.push(`    - ${flat(c.componentId)}: ${t.verdicts[c.verdict] ?? c.verdict}. ${flat(c.reason)}`);
          for (const e of c.evidence ?? []) out.push(`      - ${quoted(e)}`);
        }
      }
    }
    out.push("");
  }
  return out.join("\n") + "\n";
}

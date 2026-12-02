/**
 * The source's structure, read by a person: summary() is one line per part for the conversation
 * (headings, abstract, notes, bibliography, what is left out); markdown() is structure.md, one line
 * per block with its section, heading mark and basis, for checking and for corrections.
 */
import type { Basis, BlockRole, Structure } from "../core/document-structure.ts";
import { blocks, clip, flat, type Language, type Obj } from "./present.ts";

const LABELS = {
  ko: {
    title: "원문 구조", blocks: (n: number) => `블록 ${n}개`, pages: (n: number) => `${n}쪽`,
    headings: (n: number) => `제목 ${n}개`, noHeadings: "제목 없음: 단위는 길이로만 나뉩니다",
    more: (n: number) => `외 ${n}개`,
    abstract: "초록", noAbstract: "초록 표시 없음: 전부 본문으로 읽습니다",
    notes: (n: number) => `각주 ${n}개`, references: "참고문헌", noReferences: "참고문헌 찾지 못함",
    referencesInNotes: "참고문헌 목록 없음 (인용 문헌은 각주에서 읽음)",
    entries: (n: number) => `블록 ${n}개`, excluded: "제외", furniture: (n: number) => `머리말·꼬리말·쪽 번호 ${n}개`,
    agentExcluded: (n: number) => `에이전트가 뺀 블록 ${n}개`,
    fix: "틀린 곳은 source_structure로 고칠 수 있습니다. 블록별 판정",
    file: "원문 구조", warnings: "주의", corrections: "에이전트 수정", block: "블록", section: "구역", heading: "제목",
    sections: { abstract: "초록", body: "본문", notes: "각주", references: "참고문헌", excluded: "제외" } as Record<string, string>,
    basis: { native: "문서 서식", layout: "PDF 글자 모양·위치", label: "표시어", form: "형식", content: "내용으로 추정, 확인 필요",
      agent: "에이전트 수정" } as Record<Basis, string>,
    noteBasis: { native: "문서의 각주", layout: "PDF 쪽 아래 작은 글자", label: "'주' 절", agent: "에이전트 수정" } as Record<string, string>,
    from: (id: string) => `${id}부터`,
  },
  en: {
    title: "Source structure", blocks: (n: number) => `${n} block${n === 1 ? "" : "s"}`, pages: (n: number) => `${n} page${n === 1 ? "" : "s"}`,
    headings: (n: number) => `${n} heading${n === 1 ? "" : "s"}`, noHeadings: "No headings: units are divided by length only",
    more: (n: number) => `${n} more`,
    abstract: "Abstract", noAbstract: "No abstract label: everything is read as body",
    notes: (n: number) => `${n} note${n === 1 ? "" : "s"}`, references: "Bibliography", noReferences: "Bibliography not found",
    referencesInNotes: "No bibliography list (cited works are read from the notes)",
    entries: (n: number) => `${n} block${n === 1 ? "" : "s"}`, excluded: "Left out", furniture: (n: number) => `${n} running head${n === 1 ? "" : "s"}, footers and page numbers`,
    agentExcluded: (n: number) => `${n} block${n === 1 ? "" : "s"} the agent left out`,
    fix: "If any of this is wrong, correct it with source_structure. Block by block",
    file: "Source structure", warnings: "Warnings", corrections: "Corrections by the agent", block: "Block", section: "Section", heading: "Heading",
    sections: { abstract: "abstract", body: "body", notes: "notes", references: "bibliography", excluded: "left out" } as Record<string, string>,
    basis: { native: "the document's styles", layout: "PDF type and position", label: "label", form: "form", content: "inferred from content; check it",
      agent: "corrected by the agent" } as Record<Basis, string>,
    noteBasis: { native: "the document's notes", layout: "small type at the foot of PDF pages", label: "a Notes section", agent: "corrected by the agent" } as Record<string, string>,
    from: (id: string) => `from ${id}`,
  },
};

type Source = { format: string; pages: number | null };
const LINE = 110;

/** Runs of consecutive blocks as "seg-a–seg-b". */
function ranges(roles: BlockRole[], test: (r: BlockRole) => boolean): string[] {
  const out: string[] = [];
  for (let i = 0; i < roles.length; i++) {
    if (!test(roles[i])) continue;
    let j = i;
    while (j + 1 < roles.length && test(roles[j + 1])) j++;
    out.push(i === j ? roles[i].segmentId : `${roles[i].segmentId}–${roles[j].segmentId}`);
    i = j;
  }
  return out;
}
const bases = (roles: BlockRole[], labels: Record<string, string>, pick: (r: BlockRole) => string | null) =>
  [...new Set(roles.map(pick).filter((b): b is string => !!b))].map(b => labels[b] ?? b).join(", ");

/** Items joined with " · " up to the line's length, then "and N more". */
function fit(head: string, items: string[], t: (typeof LABELS)["ko"]): string {
  let line = head;
  for (const [n, item] of items.entries()) {
    const next = `${line}${n ? " · " : ": "}${item}`;
    if ([...next].length > LINE && n) return `${line} · ${t.more(items.length - n)}`;
    line = next;
  }
  return line;
}

export function summary(structure: Structure, document: Obj, source: Source, language: Language, path: string): string {
  const t = LABELS[language], roles = structure.roles, segments: Obj[] = document.segments;
  const text = (r: BlockRole) => clip(segments.find(s => s.segment_id === r.segmentId)?.text, 28);
  const headings = roles.filter(r => r.heading !== null && r.section !== "excluded");
  const abstract = roles.filter(r => r.section === "abstract"), notes = roles.filter(r => r.section === "notes" && r.heading === null);
  const references = roles.filter(r => r.section === "references"), first = references[0];
  const furniture = roles.filter((r, i) => r.section === "excluded" && segments[i].kind === "page_furniture").length;
  const dropped = roles.filter((r, i) => r.section === "excluded" && segments[i].kind !== "page_furniture").length;
  return blocks(
    `**${t.title}** (${[source.format.toUpperCase(), source.pages ? t.pages(source.pages) : null, t.blocks(roles.length)].filter(Boolean).join(" · ")})`,
    [
      headings.length ? `- ${fit(t.headings(headings.length), headings.map(text), t)}` : `- ${t.noHeadings}`,
      abstract.length ? `- ${t.abstract}: ${ranges(roles, r => r.section === "abstract").join(", ")} (${bases(abstract, t.basis, r => r.sectionBasis)})`
        : `- ${t.noAbstract}`,
      notes.length ? `- ${t.notes(notes.length)} (${bases(notes, t.noteBasis, r => r.sectionBasis)})` : null,
      first ? `- ${t.references}: ${t.from(first.segmentId)}, ${t.entries(references.length)} (${bases(references, t.basis, r => r.sectionBasis)})`
        : roles.some((r, i) => r.section === "notes" && ["footnote", "endnote"].includes(segments[i].kind)) ? `- ${t.referencesInNotes}` : `- ${t.noReferences}`,
      furniture || dropped ? `- ${t.excluded}: ${[furniture ? t.furniture(furniture) : null, dropped ? t.agentExcluded(dropped) : null].filter(Boolean).join(", ")}` : null,
    ],
    `${t.fix}: ${path}`);
}

/**
 * One line for a module's summary when the structure rests on inference or corrections: what to
 * check, and where (structure.md). Null when the structure came from the file's own marks and labels.
 */
export function structureNote(document: Obj, language: Language): string | null {
  const structure: Structure | undefined = document.structure;
  if (!structure?.warnings.length) return null;
  const ko = language === "ko", roles = structure.roles, reasons: string[] = [];
  const inferred = roles.find(r => r.section === "references" && r.sectionBasis === "content");
  if (inferred) reasons.push(ko ? `참고문헌을 항목 형식으로 찾음 (${inferred.segmentId}부터)` : `bibliography found by its entries' form (from ${inferred.segmentId})`);
  const notes = roles.filter(r => r.section === "notes" && r.sectionBasis === "layout").length;
  if (notes) reasons.push(ko ? `각주 ${notes}개를 PDF 쪽 아래 작은 글자에서 읽음` : `${notes} notes read from small type at the foot of PDF pages`);
  if (structure.warnings.some(w => w.startsWith("An abstract label was found")))
    reasons.push(ko ? "초록 표시 뒤 끝을 알리는 제목이 없어 본문으로 읽음" : "an abstract label no heading ended, read as body");
  if (structure.corrections.length)
    reasons.push(ko ? `에이전트 수정 ${structure.corrections.length}건 반영` : `${structure.corrections.length} agent correction${structure.corrections.length === 1 ? "" : "s"} applied`);
  if (!reasons.length) return null;
  return `${ko ? "구조 확인 필요" : "Structure to check"}: ${reasons.join("; ")} (structure.md)`;
}

/** A module's summary with the structure line after its first line, when there is one. */
export function withStructure(text: string, document: Obj, language: Language): string {
  const note = structureNote(document, language);
  if (!note) return text;
  const parts = text.split("\n\n");
  return [parts[0], note, ...parts.slice(1)].join("\n\n");
}

export function markdown(structure: Structure, document: Obj, sourceName: string, language: Language): string {
  const t = LABELS[language], out = [`# ${t.file}: ${flat(sourceName)}`, ""];
  if (structure.warnings.length) out.push(`## ${t.warnings}`, "", ...structure.warnings.map(w => `- ${flat(w)}`), "");
  if (structure.corrections.length) out.push(`## ${t.corrections}`, "",
    ...structure.corrections.map(c => `- ${c.from}${c.to !== c.from ? `–${c.to}` : ""}: ${[c.section ? t.sections[c.section] : null,
      c.heading === undefined ? null : `${t.heading} ${c.heading ? "+" : "−"}`].filter(Boolean).join(" · ")}`), "");
  out.push(`## ${t.block}`, "");
  structure.roles.forEach((r, i) => {
    const s = document.segments[i];
    const marks = [t.sections[r.section] + (r.sectionBasis ? ` (${t.basis[r.sectionBasis]})` : ""),
      r.heading ? `${t.heading} (${t.basis[r.heading]})` : null].filter(Boolean).join(" · ");
    out.push(`- ${r.segmentId} · ${flat(s.locator)} · ${marks} · ${clip(s.text, 80)}`);
  });
  return out.join("\n") + "\n";
}

/**
 * core/src/crp_core/reference_agent.py: the source-bound reference workflow for pi (index, prepare,
 * assess). Only fixed scholarly API operations are exempt from the no-network rule: agent_tool
 * reserves a lookup of a fixed plan's URL, and agent_fetch (scholarly.execute) is the one call that
 * sends it, after the plan is revalidated.
 *
 * Python's d[k], d.get, len, `in` and `for` on the state are scholarly's item, pget, len, pyIn and
 * iterate here, so a malformed state fails with Python's exception class (PyError's kind) and,
 * inside agent_lookup_result's except clause, with Python's saved text.
 */
import { createHash } from "node:crypto";
import { CorrectableToolInput, ReviewError } from "./errors.ts";
import * as components from "./reference-components.ts";
import * as meaning from "./citation-meaning.ts";
import * as manuscriptContext from "./reference-context.ts";
import * as navigation from "./reference-navigation.ts";
import * as flow from "./reference-progress.ts";
import * as raw from "./reference-raw.ts";
import * as r from "./reference-review.ts";
import * as selections from "./reference-selections.ts";
import * as s from "./scholarly.ts";
import { PyError, concat, contractError, encodable, item, iterate, pget, pyIn, str, typeName } from "./scholarly.ts";
import { check as checkLanguage } from "./language.ts";
import { binding as bindingOf, bindingFor } from "./reference-candidates.ts";
import { compareIdentity } from "./reference-integrity.ts";
import { referenceSkill } from "./reference-skill.ts";
import { executionPolicy } from "./task-execution.ts";
import { CONCERN_POLICY, CONCERN_INSTRUCTION, EXCLUSIVE_POLICY, EXCLUSIVE_INSTRUCTION, CHOICE_SCHEMA, decodeConcern, concernDisposition, validateConcernInput } from "./citation-concern.ts";
import { INDEX_SUBMISSION, INDEX_SUBMISSION_INSTRUCTION, validateIndexSubmission, indexSubmission, requireIndexSubmission } from "./reference-index-submission.ts";
import { IDENT, TEXT, blocks, checkValue, obj } from "./web-review.ts";
import { dumps } from "./compat/json.ts";
import { cpCompare, cpFind, cpLength, cpSlice, strip } from "./compat/text.ts";
import { find, fresh, isDict, key, pySet, same, substring, truthy } from "./python-values.ts";

type Obj = Record<string, any>;

export const VERSION = "scholarly-agent-1";
export const INDEX_LINK_LIMIT = 12;
export const CONTRACT = "scholarly-derived-coverage-3";
export const OBJECTIVES: Record<string, string> = {
  index: "등록된 원고 출처를 읽고 인용 표시가 붙은 정확한 주장과 참고문헌 ID를 연결한다. "
    + "sources의 entrypoint로 원고 목차를 확인한 뒤 실제 구절을 읽고 연결을 제안한다. "
    + "참고문헌 번호나 DOI는 sourceId가 아니다. 이 단계는 문헌 검색이나 내용 평가가 아니다.",
  prepare: "고정된 인용 문장에 연결된 문헌의 서지 후보와 자료를 준비한다. "
    + "서지 항목에 실제 있는 필드로 조회하고 후보의 자료를 확보한다. "
    + "acquisition의 남은 허용 경로를 진행한다. 확보 가능한 전문을 남겨 두고 종료하지 않는다. "
    + "접근 불가와 아직 시도하지 않음을 구분한다. "
    + "실제 경계에서는 호스트가 사용자 입력 대기로 전환한다. "
    + "원고 주장의 지지 여부는 다음 단계에서 평가한다.",
  assess: "먼저 원고 인용문만 보고 register_reference_components로 대조 요소를 고정한다. "
    + "7개 차원마다 present/not_stated/uncertain과 원고의 정확한 구절을 기록한다. "
    + "not_stated는 원고에 명시되지 않았다는 모델 판단이지 누락의 결함이 아니다. "
    + "uncertain은 미확인으로 남긴다. 고정 뒤 실제 문헌을 읽고 각 요소에 근거를 연결한다. "
    + "수치만 읽고 비교군·모형·인과 해석까지 지지로 묶지 않는다. "
    + "답할 질문: 실제로 읽은 출처에 비추어, 원고의 인용 사용을 의심할 구체적인 이유가 있는가? "
    + "원고가 문헌의 결과·대상·조건·확실성·의미를 잘못 옮기거나 확대했고, "
    + "그 차이가 독자의 판단에 영향을 주는지 살핀다. sources의 entrypoint로 실제 구절을 읽는다. "
    + "의심이 있으면 reason에 원고의 어떤 표현과 출처의 어떤 구절 사이에 어떤 차이가 있는지, "
    + "왜 중요한지, 가장 선의의 저자 해석으로도 의심이 남는지를 설명한다. "
    + "그 의심을 판별할 구체적인 질문만 question에 기록한다. 확정적 오류일 필요는 없다. "
    + "구체적인 의심이 없으면 question은 null이다. 질문 없는 대조도 정상적인 종료다. "
    + "supported 또는 unresolved에는 반드시 null을 쓴다. partial도 질문이 없을 수 있다. "
    + "초록에 세부 수치가 없음, 미열람 본문, 정상적인 반올림·바꿔쓰기, 자료 미확보, "
    + "단순한 '전문을 확인해 달라'는 요청만으로 질문을 만들지 않는다. "
    + "확인하지 못한 것은 limits에 남기되 원고의 결함이나 사용자 확인 질문으로 바꾸지 않는다. "
    + "정확한 인용과 한계를 저장하며 초록 기반 대조는 잠정적이고 출처가 없으면 unresolved다."
    + " 추가 자료가 필요하면 request_reference_materials로 필요한 구절·표와 현재 관찰을 보존하고 "
    + "확보 단계로 돌아간다. 읽지 않은 수치·버전·결과를 기억으로 채우지 않는다.",
};
const BINDINGS_RULE = "Only a reviewer confirms citation links, identities and adopts/rejects assessments.";
const AGENT_RULE = "Citation links and machine bindings are proposals, not reviewer confirmation. Only reviewers "
  + "adopt or reject. Prepare sources before assessment. An unmatched reference remains "
  + "unresolved. Do not manufacture concerns. Distinguish abstract, full text and preprint "
  + "versions.";
/** str.replace: every occurrence. */
const replaced = (text: string, old: string, value: string) => text.split(old).join(value);
export const SYSTEM = replaced(r.SYSTEM, BINDINGS_RULE, AGENT_RULE);

export const COMPONENT_INSTRUCTION = "plan이 없으면 원고 구절로 요소를 먼저 고정한다. 기존 plan은 변경하지 않는다. 각 "
  + "present/uncertain ID를 개별 대조하고 미확인은 unresolved로 남긴다. 다른 요소의 근거를 "
  + "기억으로 대신하지 않는다. 요소별 근거만 한 번 제출한다. 전체 verdict와 문헌별 coverage는 "
  + "코드가 계산한다. 보조 열람은 문맥으로 남기며 근거로 자동 승격하지 않는다. 요소 구분·의미 "
  + "지지는 모델 판단이며 호스트가 그 정확성을 보증하지 않는다.";
export const SELECTION_INSTRUCTION = "read_reference의 evidenceOptions에서 selectionId만 선택한다. block은 원문 블록 전체, line은 "
  + "한 물리적 행이다. 떨어진 행은 별도 근거다. 문장 분할이나 의미 판정이 아니며 인용을 다시 쓰지 "
  + "않는다. 행 선택은 블록당 256개까지이며 이후 행은 등록된 행 블록을 읽거나 전체 블록을 선택한다.";

// An English review: the same tasks and rules, writing in English. Only what the model reads is
// translated; stored review state keeps the original host text.
export const SYSTEM_EN = replaced(r.SYSTEM_EN, BINDINGS_RULE, AGENT_RULE);
export const OBJECTIVES_EN: Record<string, string> = {
  index: "Read the registered manuscript source and link each exact claim carrying a citation mark "
    + "to its reference ID. Check the manuscript contents with the sources entrypoint, then read "
    + "the actual passages and propose links. A reference number or DOI is not a sourceId. This "
    + "stage is neither a literature search nor a content assessment.",
  prepare: "Prepare the bibliographic candidates and materials of the works linked to the fixed "
    + "citing sentence. Query with the fields actually present in the bibliography entry and "
    + "obtain the candidates' materials. Continue the remaining permitted paths in acquisition. "
    + "Do not stop while an obtainable full text remains. Distinguish inaccessible from not yet "
    + "attempted. At a real boundary the host switches to waiting for the reviewer. Whether the "
    + "manuscript's claim is supported is assessed in the next stage.",
  assess: "First, from the manuscript citation alone, fix the comparison components with "
    + "register_reference_components. For each of the 7 dimensions record "
    + "present/not_stated/uncertain and the manuscript's exact passage. not_stated is the "
    + "model's judgement that the manuscript does not state it, not a defect of omission. Leave "
    + "uncertain as unchecked. After fixing, read the actual works and link evidence to each "
    + "component. Do not read only the figures and count comparison groups, models or causal "
    + "interpretation as supported too. The question to answer: in light of the sources actually "
    + "read, is there a concrete reason to doubt the manuscript's use of the citation? Look at "
    + "whether the manuscript misreports or overstates the work's results, population, "
    + "conditions, certainty or meaning, and whether that difference affects the reader's "
    + "judgement. Read the actual passages with the sources entrypoint. If there is a doubt, "
    + "explain in reason what difference lies between which manuscript wording and which source "
    + "passage, why it matters, and whether it survives the most charitable reading of the "
    + "author. Record in question only a concrete question that would settle that doubt. It need "
    + "not be a definite error. If there is no concrete doubt, question is null. A comparison "
    + "without a question is a normal ending. supported or unresolved must use null. partial may "
    + "also have no question. Do not create a question only because the abstract lacks detailed "
    + "figures, the full text is unread, there is ordinary rounding or paraphrase, materials are "
    + "unobtained, or simply to ask that the full text be checked. Leave what you could not "
    + "check in limits, without turning it into a manuscript defect or a question for the "
    + "reviewer. Save exact quotations and limits; a comparison based on the abstract is "
    + "provisional, and without a source it is unresolved. If more materials are needed, use "
    + "request_reference_materials to keep the needed passages or tables and the current "
    + "observation, and return to the preparation stage. Never fill in unread figures, versions "
    + "or results from memory.",
};
const COMPONENT_INSTRUCTION_EN = "If there is no plan, first fix the components with manuscript passages. Do not change an "
  + "existing plan. Compare each present/uncertain ID separately and leave unchecked ones "
  + "unresolved. Do not substitute another component's evidence from memory. Submit only "
  + "per-component evidence, once. Code computes the overall verdict and each work's coverage. "
  + "Supplementary readings remain context and are not promoted to evidence automatically. "
  + "Separating components and semantic support are model judgements; the host does not guarantee "
  + "their accuracy.";
const SELECTION_INSTRUCTION_EN = "Choose only a selectionId from read_reference's evidenceOptions. block is a whole source "
  + "block; line is one physical line. Separate lines are separate evidence. This is neither "
  + "sentence splitting nor a semantic judgement, and never rewrites the quotation. Up to 256 line "
  + "selections per block; beyond that, read the registered line block or choose the whole block.";
/** Korean host text that reaches the model; exact strings, longest first when embedded. */
export const HOST_TEXT_EN: Record<string, string> = {
  [COMPONENT_INSTRUCTION]: COMPONENT_INSTRUCTION_EN,
  [SELECTION_INSTRUCTION]: SELECTION_INSTRUCTION_EN,
  "초록 기반 잠정 검토입니다.": "Provisional review based on the abstract.",
  "학술 API 요청 한도에 도달했습니다.": "The scholarly API request limit has been reached.",
  "동일성 연결과 확보된 출처를 재사용해 별도 대조 단계로 넘깁니다.":
    "Reusing the identity links and obtained sources, this moves to a separate comparison "
    + "stage.",
  "자료 준비 상태만 확인합니다. 실제 열람·의미 지지는 새 대조에서 확인해야 합니다.":
    "Only the readiness of materials is confirmed. Actual reading and semantic support must be "
    + "checked in the new comparison.",
  "핵심 주장·관계": "Core claim and relation",
  "수치·효과 추정치": "Figures and effect estimates",
  "비교 대상·기준군": "Comparison and reference group",
  "대상·상황·범위": "Population, setting and scope",
  "연구 설계·모형·조건": "Study design, model and conditions",
  "확실성·인과 해석": "Certainty and causal interpretation",
  "그 밖의 인용 내용": "Other cited content",
  "요소별 판단에서 코드가 합산한 분류입니다. 개별 이유는 요소별 기록에 보존합니다.":
    "A classification computed by code from the per-component judgements. Individual reasons "
    + "are kept in the per-component records.",
  "이 문헌에 연결된 요소별 근거가 없습니다.": "No per-component evidence is linked to this work.",
  "서지 제목과 식별자 또는 저자·연도 일치 · 기계 식별이며 사용자 확인 아님":
    "Bibliographic title and identifier, or author and year, match · machine identification, "
    + "not reviewer confirmation",
  "서지 동일성을 자동 확정할 수 없습니다. 후보를 확인해 주세요.":
    "Bibliographic identity cannot be confirmed automatically. Please check the candidates.",
  "일치 가능한 서로 다른 문헌이 여러 개입니다. 사용자가 후보를 선택해야 합니다.":
    "Several different works could match. The reviewer must choose a candidate.",
  "같은 서지의 다른 판입니다. 원고가 인용한 권·쪽은 다른 후보와 일치합니다.":
    "Another publication of the same work. The volume and page the manuscript cites match "
    + "a different candidate.",
  "XML의 본문·표·캡션 텍스트를 보존합니다. 이미지와 외부 부록 파일은 미검증입니다.":
    "Body, table and caption text from the XML are kept. Images and external supplementary "
    + "files are unverified.",
  "동일 DOI의 추가 원문 메타데이터를 하나로 확인하지 못했습니다.":
    "Additional source metadata for the same DOI could not be confirmed as one record.",
  "인용 문헌의 동일성을 확정하지 못해 내용 대조를 진행하지 않았습니다.":
    "The cited work's identity could not be confirmed, so no content comparison was made.",
  "허용된 고정 API 경로에서 검토에 필요한 전문을 확보하지 못했습니다.":
    "The full text needed for the review could not be obtained from the permitted fixed API "
    + "paths.",
  "추가 구절·표·자료가 필요하지만 자동으로 확보할 허용 경로가 남지 않았습니다.":
    "More passages, tables or materials are needed, but no permitted path remains to obtain "
    + "them automatically.",
  "승인된 학술 API 작업 한도에 도달했습니다. 실패한 URL은 재시도하지 않습니다.":
    "The approved scholarly API work limit has been reached. Failed URLs are not retried.",
  "승인된 모델 실행 한도에 도달했습니다. 기존 예산과 사용량은 그대로 보존했습니다.":
    "The approved model run limit has been reached. The existing budget and usage are kept.",
  "이 후보가 원고에서 인용한 바로 그 문헌인지 확인이 필요합니다.":
    "It needs to be confirmed that this candidate is the very work the manuscript cites.",
  "인용 내용을 대조할 본문·표·구절이 필요합니다. 미확보 내용은 판단하지 않습니다.":
    "Body text, tables or passages are needed to compare the cited content. Unobtained "
    + "content is not judged.",
};
// sorted(HOST_TEXT_EN, key=len, reverse=True): a stable sort, so equal lengths keep their order.
const HOST_KEYS = Object.keys(HOST_TEXT_EN).sort((a, b) => cpLength(b) - cpLength(a));

// ---------------------------------------------------------------------------------------------
// Python's operations on the state's values, with Python's exception classes.

/** len(v) */
function len(v: unknown): number {
  if (Array.isArray(v)) return v.length;
  if (typeof v === "string") return cpLength(v);
  if (isDict(v)) return Object.keys(v).length;
  throw new PyError("TypeError", `object of type '${typeName(v)}' has no len()`);
}
/** d.setdefault(k, fallback) */
function setdefault(d: unknown, k: string, fallback: unknown): any {
  if (!isDict(d)) throw new PyError("AttributeError", `'${typeName(d)}' object has no attribute 'setdefault'`);
  if (!Object.hasOwn(d, k)) d[k] = fallback;
  return d[k];
}
/** list.append(v) */
function append(list: unknown, v: unknown): void {
  if (!Array.isArray(list)) throw new PyError("AttributeError", `'${typeName(list)}' object has no attribute 'append'`);
  list.push(v);
}
/** {**v}: a mapping only. */
function spread(v: unknown): Obj {
  if (!isDict(v)) throw new PyError("TypeError", `'${typeName(v)}' object is not a mapping`);
  return v;
}
/** d[k] = v on a value that must be a dict, with a hashable key. */
function setItem(d: unknown, k: unknown, v: unknown): void {
  if (!isDict(d)) throw new PyError("TypeError", `'${typeName(d)}' object does not support item assignment`);
  if (k !== null && typeof k === "object") throw new PyError("TypeError", `unhashable type: '${typeName(k)}'`);
  d[k === null ? "null" : typeof k === "boolean" ? (k ? "true" : "false") : String(k)] = v;
}
/** a > b for Python numbers (a bool is an int) and strings. */
function greater(a: unknown, b: unknown): boolean {
  const num = (v: unknown) => typeof v === "number" || typeof v === "boolean";
  if (num(a) && num(b)) return Number(a) > Number(b);
  if (typeof a === "string" && typeof b === "string") return cpCompare(a, b) > 0;
  throw new PyError("TypeError", `'>' not supported between instances of '${typeName(a)}' and '${typeName(b)}'`);
}
/** type(v) is int (a JSON 2.0 is 2 here). */
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
/** {k: p.get(k) for k in keys} */
const pick = (p: unknown, keys: string[]): Obj => Object.fromEntries(keys.map(k => [k, pget(p, k)]));
/** set(params) == wanted, as Python's sets. */
function sameKeys(value: unknown, wanted: string[]): boolean {
  const keys = pySet(iterate(value));
  return keys.size === wanted.length && wanted.every(k => keys.has(k));
}
/** next(x for x in rows if test(x)) without a default. */
function first(rows: unknown, test: (x: any) => boolean): any {
  for (const x of iterate(rows)) if (test(x)) return x;
  throw new PyError("StopIteration", "");
}
/** _hash, with str.encode()'s error (UnicodeEncodeError, a ValueError) for a lone surrogate. */
function hashOf(value: unknown): string {
  encodable(dumps(value, { sortKeys: true, ensureAscii: false }));
  return r.hash(value);
}
/** len(s.strip()), for a value already known to be a str. */
const strippedLength = (v: string) => cpLength(strip(v));
/** s.count(sub) for a nonempty sub, by code point. */
function count(text: string, sub: string): number {
  let n = 0;
  for (let at = cpFind(text, sub); at >= 0; at = cpFind(text, sub, at + cpLength(sub))) n++;
  return n;
}

// ---------------------------------------------------------------------------------------------
// The English copy of what the model reads.

function inEnglish(value: unknown): unknown {
  if (typeof value === "string") {
    if (Object.hasOwn(HOST_TEXT_EN, value)) return HOST_TEXT_EN[value];
    let out = value;
    for (const k of HOST_KEYS) if (substring(out, k)) out = replaced(out, k, HOST_TEXT_EN[k]);
    return out;
  }
  if (isDict(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, inEnglish(v)]));
  if (Array.isArray(value)) return value.map(inEnglish);
  return value;
}

function resultIn(language: unknown, reply: unknown): unknown {
  if (checkLanguage(language as string) === "ko" || !isDict(reply) || !Object.hasOwn(reply, "result")) return reply;
  return { ...reply, result: inEnglish(reply.result) };
}

export function agentTask(document: Obj, state: Obj, jobId: unknown, stage: unknown, linkId: unknown = null, language: unknown = "ko"): Obj {
  const task = agentTaskCore(document, state, jobId, stage, linkId);
  const policy = jobOf(state, jobId).componentUncertaintyPolicy;
  const sourceUncertainty = stage === "assess" && !!policy;
  const uncertaintyInstruction = policy === components.MEANING_UNCERTAINTY ? components.READABLE_CONTEXT_INSTRUCTION + " " + meaning.INSTRUCTION
    : policy === components.READABLE_CONTEXT_UNCERTAINTY ? components.READABLE_CONTEXT_INSTRUCTION
    : policy === components.CONTEXT_UNCERTAINTY ? components.CONTEXT_INSTRUCTION : components.SOURCE_INSTRUCTION;
  if (sourceUncertainty) {
    task.packet.task = replaced(task.packet.task, "uncertain은 미확인으로 남긴다.", "원고 의미의 모호함과 출처 확인 대기를 구분한다.");
    task.packet.task += "\n" + uncertaintyInstruction;
    task.contract.system += "\n" + uncertaintyInstruction;
  }
  const concernPolicy = jobOf(state, jobId).concernPolicy;
  if (stage === "assess" && [CONCERN_POLICY, EXCLUSIVE_POLICY].includes(concernPolicy)) {
    const instruction = concernPolicy === EXCLUSIVE_POLICY ? EXCLUSIVE_INSTRUCTION : CONCERN_INSTRUCTION;
    task.contract.system += "\n" + instruction;
    task.packet.concernDispositionPolicy = instruction;
  }
  if (checkLanguage(language as string) === "ko") return task;
  const packet = inEnglish({ ...task.packet, task: OBJECTIVES_EN[stage as string] }) as Obj;
  const contract = { ...task.contract, system: SYSTEM_EN + (task.packet.concernDispositionPolicy ? "\n" + task.packet.concernDispositionPolicy : ""), skill: referenceSkill("en") };
  if (sourceUncertainty) {
    packet.task = replaced(packet.task, "Leave uncertain as unchecked.", "Distinguish manuscript ambiguity from pending source verification.");
    packet.task += "\n" + uncertaintyInstruction;
    contract.system += "\n" + uncertaintyInstruction;
  }
  return { ...task, packet, contract };
}

export const agentTool = (document: Obj, state: Obj, artifact: Obj, name: unknown, params: any, language: unknown = "ko") =>
  resultIn(language, agentToolCore(document, state, artifact, name, params));

export const agentReadResponse = (document: Obj, state: Obj, artifact: Obj, name: unknown, params: any, response: unknown, language: unknown = "ko") =>
  resultIn(language, agentReadResponseCore(document, state, artifact, name, params, response));

export function agentProgress(document: Obj, state: Obj, jobId: unknown, linkId: unknown, language: unknown = "ko"): unknown {
  const view = agentProgressCore(document, state, jobId, linkId);
  return checkLanguage(language as string) === "en" ? inEnglish(view) : view;
}

export const agentIndexHandoff = (document: Obj, state: Obj, artifact: Obj, language: unknown = "ko") =>
  resultIn(language, agentIndexHandoffCore(document, state, artifact));

// ---------------------------------------------------------------------------------------------
// The state's records.

/** _valid */
function valid(document: Obj, state: Obj): void {
  if (!same(pget(state, "version"), VERSION) || !same(pget(state, "sourceHash"), item(document, "sha256"))) {
    throw new ReviewError("Scholarly workspace changed");
  }
}

/** _job */
function jobOf(state: Obj, jid: unknown): Obj {
  const job = find(iterate(item(state, "jobs")), (j: Obj) => same(item(j, "id"), jid));
  if (!truthy(job)) throw new ReviewError("Unknown scholarly job");
  return job;
}

/** _candidate: an inherited copy first, then any lookup's candidate. */
function candidateOf(state: Obj, cid: unknown, job: Obj | null = null): Obj {
  const inherited = find(iterate(pget(truthy(job) ? job : {}, "inheritedCandidates", [])), (c: Obj) => same(item(c, "id"), cid));
  if (truthy(inherited)) return inherited;
  let found: Obj | null = null;
  search: for (const lookup of iterate(item(state, "lookups"))) {
    for (const c of iterate(pget(lookup, "candidates", []))) if (same(item(c, "id"), cid)) { found = c; break search; }
  }
  if (!truthy(found)) throw new ReviewError("Unknown source candidate");
  return found!;
}

/** _link */
function linkOf(job: Obj, lid: unknown): Obj {
  const link = find(iterate(item(job, "links")), (l: Obj) => same(item(l, "id"), lid));
  if (!truthy(link)) throw new ReviewError("Unknown citation link");
  return link;
}

export function agentStart(document: Obj, state: Obj | null, jobId: unknown, entries: unknown, priorJob: unknown = null, linkId: unknown = null, reason: unknown = "", concernPolicy: unknown = null): Obj {
  if (concernPolicy !== null && ![CONCERN_POLICY, EXCLUSIVE_POLICY].includes(concernPolicy as string)) throw new ReviewError("Unknown citation concern policy");
  if (state === null) {
    state = { version: VERSION, sourceHash: item(document, "sha256"), jobs: [], lookups: [], sources: [], decisions: [] };
  }
  valid(document, state!);
  if (iterate(item(state, "jobs")).some(j => same(item(j, "id"), jobId))) throw new ReviewError("This scholarly job already exists; no restart");
  // Entries come from native parsing, never model-supplied bibliographies.
  const canonical = r.referenceStart(document).entries;
  if (!same(entries, canonical)) throw new ReviewError("Bibliography changed from native source");
  if (!truthy(entries) && !truthy(priorJob)) {
    // Nothing to link: the index task could only invent reference ids.
    throw new ReviewError("No reference list or notes citing works were recognized in this "
      + "manuscript; the citation review needs one");
  }
  if (typeof reason !== "string" || cpLength(reason) > 20000) throw new ReviewError("Invalid reviewer reason");
  state = fresh(state) as Obj;
  if (truthy(priorJob) !== truthy(linkId)) throw new ReviewError("A reconsideration needs both prior job and link");
  const links = truthy(priorJob) && truthy(linkId) ? [fresh(linkOf(jobOf(state, priorJob), linkId))] : [];
  const bindings = links.length ? fresh(item(jobOf(state, priorJob), "bindings")) : {};
  const priorComponents = truthy(priorJob) ? jobOf(state, priorJob) : null;
  if (priorComponents) { components.validateUncertainty(priorComponents); selections.validateInputPolicy(priorComponents); validateConcernInput(priorComponents); }
  const componentUncertaintyPolicy = priorComponents ? priorComponents.componentUncertaintyPolicy : concernPolicy ? components.MEANING_UNCERTAINTY : undefined;
  const evidenceInputPolicy = priorComponents ? priorComponents.evidenceInputPolicy : concernPolicy ? selections.INPUT_POLICY : undefined;
  const skill = referenceSkill();
  append(item(state, "jobs"), {
    id: jobId,
    contract: CONTRACT,
    ...(priorComponents ? priorComponents.concernPolicy ? { concernPolicy: priorComponents.concernPolicy } : {} : concernPolicy ? { concernPolicy } : {}),
    ...(!truthy(priorJob) && concernPolicy ? {indexSubmissionPolicy: INDEX_SUBMISSION} : {}),
    ...(componentUncertaintyPolicy ? {componentUncertaintyPolicy} : {}),
    ...(evidenceInputPolicy ? { evidenceInputPolicy } : {}),
    flow: flow.FLOW,
    entries,
    links,
    bindings,
    assessments: [],
    passages: [],
    notes: [],
    prepared: [],
    status: "running",
    networkCount: 0,
    networkLimit: 40,
    reason,
    skill: { name: skill.name, sha256: skill.sha256 },
    indexFinished: links.length > 0,
    reusePrepared: links.length > 0,
    indexRead: [],
    indexDeferred: [],
    summary: "",
    limits: "",
    phaseNotes: [],
    materialRequests: [],
    checkpoints: [],
    deferredLinks: [],
    // uncheckedLinks: added when the host leaves a citation unchecked (agentLeaveUnchecked).
  });
  if (links.length) {
    const prior = jobOf(state, priorJob);
    const jobs = item(state, "jobs"), next = jobs[jobs.length - 1];
    if (!isDict(bindings)) throw new PyError("AttributeError", `'${typeName(bindings)}' object has no attribute 'values'`);
    const inherited: Obj[] = [];
    for (const b of Object.values(bindings)) {
      const cid = item(b, "candidateId");
      if (typeof cid !== "string") throw new PyError("AttributeError", `'${typeName(cid)}' object has no attribute 'startswith'`);
      if (!cid.startsWith("uploaded-")) inherited.push(fresh(candidateOf(state, item(b, "candidateId"), prior)));
    }
    next.inheritedCandidates = inherited;
    next.phaseNotes = iterate(pget(prior, "phaseNotes", [])).filter(n => same(item(n, "linkId"), linkId))
      .map(n => ({ ...spread(fresh(n)), priorJob }));
    if (pyIn(linkId, pget(prior, "scopeOverrides", {}))) {
      const overrides: Obj = {};
      setItem(overrides, linkId, item(item(prior, "scopeOverrides"), linkId as string));
      next.scopeOverrides = overrides;
    }
    next.materialRequests = iterate(pget(prior, "materialRequests", []))
      .filter(n => same(item(n, "linkId"), linkId) && !truthy(pget(n, "returnedForAssessment")))
      .map(n => ({ ...spread(fresh(n)), priorJob }));
    if (flow.progress(state, next, links[0]).references.every((row: Obj) => truthy(item(row, "ready")))
      && !truthy(flow.pendingReferences(state, next, links[0]))) {
      next.prepared = [linkId];
    }
  }
  return state;
}

function indexBatch(job: Obj): Obj {
  return {
    limit: INDEX_LINK_LIMIT,
    admitted: len(item(job, "links")),
    remaining: Math.max(0, INDEX_LINK_LIMIT - len(item(job, "links"))),
    deferred: len(pget(job, "indexDeferred", [])),
    handoff: "host_after_tool_batch",
    coverage: "partial_or_unknown",
  };
}

/** Seal a full admitted batch at the pi turn boundary, never after an error. */
function agentIndexHandoffCore(document: Obj, state: Obj, artifact: Obj): Obj {
  valid(document, state);
  let job = jobOf(state, item(artifact, "jobId"));
  validateIndexSubmission(job, artifact);
  components.validateUncertainty(job, artifact);
  selections.validateInputPolicy(job, artifact);
  validateConcernInput(job, artifact);
  if (!same(item(job, "status"), "running") || !same(item(artifact, "stage"), "index")) {
    throw new ReviewError("Only an active index phase can hand off a batch");
  }
  if (truthy(item(artifact, "done")) || truthy(item(job, "indexFinished"))) throw new ReviewError("Index phase already finished; no repeat handoff");
  if (len(item(job, "links")) > INDEX_LINK_LIMIT) throw new ReviewError("Stored index exceeds capacity; no automatic repair");
  if (len(job.links) < INDEX_LINK_LIMIT) return { closed: false };
  state = fresh(state);
  artifact = fresh(artifact);
  job = jobOf(state, item(artifact, "jobId"));
  job.indexFinished = true;
  job.indexStop = "capacity";
  if (job.indexSubmissionPolicy) job.indexSubmission = indexSubmission(document, job, INDEX_LINK_LIMIT);
  job.summary = `이번 배치의 인용문 ${INDEX_LINK_LIMIT}개를 문헌 대조로 넘겼습니다.`;
  job.limits = "한 배치의 연결 상한에 도달했습니다. 전체 인용을 추출하거나 검토했다는 뜻은 아닙니다. "
    + `같은 응답의 추가 후보 ${len(pget(job, "indexDeferred", []))}개는 미대조 상태로 보존했습니다.`;
  artifact.done = true;
  return { closed: true, state, artifact, result: { indexStop: "capacity", indexBatch: indexBatch(job) } };
}

/** _sources: the best obtained source of each identified reference, frozen for the comparison. */
function sourcesOf(state: Obj, job: Obj, link: Obj): Obj[] {
  const sources: Obj[] = [];
  for (const rid of iterate(item(link, "referenceIds"))) {
    const binding = pget(item(job, "bindings"), rid);
    if (!truthy(binding) || !pyIn(item(binding, "status"), ["machine_match", "reviewer_selected"])) continue;
    // Freeze the best obtained source; later PDFs/other jobs cannot silently replace it.
    const rows = iterate(item(state, "sources")).filter(p => same(item(p, "candidateId"), item(binding, "candidateId")));
    const full = rows.filter(p => pyIn(item(p, "kind"), ["fulltext", "uploaded_pdf"]));
    for (const source of full.length ? full.slice(-1) : rows.slice(-1)) {
      sources.push({ ...spread(source), referenceId: rid, identityStatus: item(binding, "status") });
    }
  }
  return sources;
}

function markStale(state: Obj): Obj {
  for (const job of iterate(item(state, "jobs"))) {
    for (const record of iterate(item(job, "assessments"))) {
      setItem(record, "stale", !same(item(record, "sourceHash"), hashOf(sourcesOf(state, job, linkOf(job, item(record, "linkId"))))));
    }
  }
  return state;
}

function agentTaskCore(document: Obj, state: Obj, jobId: unknown, stage: unknown, linkId: unknown = null): Obj {
  valid(document, state);
  const job = jobOf(state, jobId);
  validateIndexSubmission(job);
  components.validateUncertainty(job);
  selections.validateInputPolicy(job);
  validateConcernInput(job);
  if (!same(item(job, "status"), "running") || !pyIn(stage, ["index", "prepare", "assess"])) throw new ReviewError("Scholarly job is not active");
  if (!same(pget(job, "contract"), CONTRACT)) throw new ReviewError("Reference job contract changed; start a fresh job");
  const artifact: Obj = { jobId, stage, done: false, read: [],
    ...(job.concernPolicy === EXCLUSIVE_POLICY ? { concernInputPolicy: EXCLUSIVE_POLICY } : {}),
    ...(job.componentUncertaintyPolicy ? { componentUncertaintyPolicy: job.componentUncertaintyPolicy } : {}),
    ...(job.evidenceInputPolicy ? { evidenceInputPolicy: job.evidenceInputPolicy } : {}),
    ...(job.indexSubmissionPolicy ? {indexSubmissionPolicy:job.indexSubmissionPolicy} : {}) };
  const reads = r.referenceContract("reference_index").tools.slice(0, 3);
  reads.push(...navigation.tools());
  let specs: Obj[], packet: Obj, link: Obj | null = null;
  if (stage === "index") {
    if (truthy(item(job, "indexFinished"))) throw new ReviewError("Index phase already finished");
    artifact.sources = [{ id: "manuscript", kind: "manuscript",
      blocks: blocks(document).map(b => ({ id: b.id, locator: b.locator, text: b.text, section: b.section })) }];
    specs = [
      ...reads,
      {
        name: "propose_reference_link",
        description: "Propose one exact citation sentence and reference IDs. "
          + `One batch admits at most ${INDEX_LINK_LIMIT} links; `
          + "the host hands it off after this tool batch. Extra valid proposals "
          + "in the same response are preserved as unassessed deferred candidates.",
        parameters: r.LINK,
      },
      {
        name: "finish_reference_task",
        description: "Finish mapping with scope and limits. Not a coverage certificate.",
        parameters: obj({ summary: TEXT, limits: TEXT }),
      },
    ];
    packet = { stage, entries: item(job, "entries"), existingLinks: item(job, "links"), indexBatch: indexBatch(job) };
    if (job.indexSubmissionPolicy) packet.indexSubmission = {...indexSubmission(document, job, INDEX_LINK_LIMIT), instruction:INDEX_SUBMISSION_INSTRUCTION};
  } else {
    link = linkOf(job, linkId);
    artifact.linkId = linkId;
    if (stage === "prepare") {
      specs = [
        {
          name: "resolve_reference",
          description: "Find public candidates. Fields must be exact bibliography substrings, "
            + "not manuscript text; use empty strings for unknown fields. "
            + "The host chooses an unattempted fixed path. No retry of attempted URLs.",
          parameters: obj({
            referenceId: IDENT,
            title: { type: "string", maxLength: 300 },
            author: { type: "string", maxLength: 300 },
            year: { type: "string", maxLength: 4 },
          }),
        },
        {
          name: "get_reference_sources",
          description: "Match identity; obtain abstract/API text or external OA locations. "
            + "Call again for remaining fixed source paths. No retry of attempted URLs. "
            + "External locations are listed only, not fetched.",
          parameters: obj({ candidateId: IDENT }),
        },
        {
          name: "finish_reference_preparation",
          description: "Save preparation observations. Remaining permitted acquisition returns "
            + "continue_required, not an error. At an actual boundary the host pauses "
            + "for reviewer input; it does not certify a completed comparison.",
          parameters: obj({ summary: TEXT, limits: TEXT }),
        },
      ];
      packet = {
        stage,
        claim: link,
        entries: iterate(item(link, "referenceIds")).map(rid => r.entryOf(job, rid)),
        bindings: item(job, "bindings"),
        reviewerReason: item(job, "reason"),
      };
    } else {
      if (!pyIn(linkId, item(job, "prepared"))) throw new ReviewError("Prepare sources in a separate phase first");
      const sources = sourcesOf(state, job, link);
      artifact.sources = fresh(sources);
      artifact.sourceHash = hashOf(sources);
      artifact.evidenceContract = selections.VERSION;
      artifact.assessmentContract = CONTRACT;
      artifact.componentContract = components.componentVersion(job);
      artifact.componentPlan = fresh(pget(pget(job, "componentPlans", {}), linkId));
      if (components.usesManuscriptContext(job.componentUncertaintyPolicy)) {
        artifact.manuscriptContext = manuscriptContext.freeze(document, link);
        artifact.manuscriptContextRead = [];
      }
      const titles: Obj = {};
      for (const rid of iterate(item(link, "referenceIds"))) {
        const title = pget(pget(item(job, "bindings"), rid, {}), "title");
        setItem(titles, rid, truthy(title) ? title : item(r.entryOf(job, rid), "text"));
      }
      artifact.referenceTitles = titles;
      specs = [
        {
          name: "register_reference_components",
          description: "Before source navigation/reading, freeze the manuscript claim's seven "
            + "dimensions exactly once. present/uncertain need an exact excerpt from "
            + "claim.quote. Select an issued claim selectionId, never retype a quote. "
            + "not_stated needs selectionId=null; "
            + (components.allowsClearContext(job.componentUncertaintyPolicy) ? "assertion must be present or uncertain, never not_stated. " : "assertion must be present. ")
            + "Return host component IDs. Existing plans cannot be replaced.",
          parameters: components.selectionSchema(components.claimSelections(document, job, link), job.componentUncertaintyPolicy),
        },
        ...reads,
        {
          name: "request_reference_materials",
          description: "Preserve current observations and name the missing evidence. End this "
            + "comparison phase; the host returns to permitted acquisition or a reviewer "
            + "checkpoint. Does not grant network or restart a failed request.",
          parameters: obj({ referenceIds: { type: "array", minItems: 1, maxItems: 12, items: IDENT }, summary: TEXT, need: TEXT }),
        },
        {
          name: "save_reference_assessment",
          description: "Save the comparison, not a mandatory question. question=null is valid, "
            + "including partial support. Only partial/contradicted with read evidence "
            + "may propose a concrete citation-use question. Evidence accepts only "
            + "selectionId values issued by read_reference.evidenceOptions. The host "
            + "copies the exact block or separate line; never type or join quotes. "
            + "components must account for every frozen present/uncertain ID and map "
            + "each selection once. Evidence items contain only selectionId; the host "
            + "derives referenceId from the issued selection. Non-unresolved judgments "
            + "need read evidence. Optional not_stated dispositions must be unresolved "
            + "with empty evidence; they are preserved but excluded from aggregation. "
            + "Submit reason, limits, components and question only. "
            + "The host derives overall/per-reference verdicts and evidence unions. "
            + "Do not submit verdict or coverage, or duplicate an evidence catalog. "
            + "Use at most eight distinct selections per reference across components; "
            + "reuse the same issued selection across components when relevant. "
            + "Auxiliary reads stay context, not automatically supporting evidence. "
            + "Never adopt.",
          parameters: obj({ ...components.assessmentSchema(job.componentUncertaintyPolicy).properties, question: { ...TEXT, type: ["string", "null"] } }),
        },
      ];
      const bindings: Obj = {};
      for (const rid of iterate(item(link, "referenceIds"))) setItem(bindings, rid, pget(item(job, "bindings"), rid));
      packet = {
        stage,
        claim: link,
        componentAccounting: {
          contract: components.componentVersion(job),
          dimensions: components.DIMENSIONS,
          claimSelectionContract: components.CLAIM_SELECTIONS,
          claimSelections: components.claimSelections(document, job, link),
          maxSelectionsPerReference: components.MAX_SELECTIONS,
          plan: artifact.componentPlan,
          instruction: job.componentUncertaintyPolicy === components.MEANING_UNCERTAINTY ? components.READABLE_CONTEXT_INSTRUCTION + " " + meaning.INSTRUCTION
            : job.componentUncertaintyPolicy === components.READABLE_CONTEXT_UNCERTAINTY ? components.READABLE_CONTEXT_INSTRUCTION
            : job.componentUncertaintyPolicy === components.CONTEXT_UNCERTAINTY ? components.CONTEXT_INSTRUCTION
            : job.componentUncertaintyPolicy ? components.SOURCE_INSTRUCTION : COMPONENT_INSTRUCTION,
        },
        evidenceSelection: { contract: selections.VERSION, instruction: SELECTION_INSTRUCTION,
          ...(job.evidenceInputPolicy ? { inputPolicy: job.evidenceInputPolicy, inputInstruction: selections.INPUT_INSTRUCTION } : {}) },
        references: iterate(item(link, "referenceIds")).map(rid => r.entryOf(job, rid)),
        sources: sources.map(p => pick(p, ["id", "referenceId", "kind", "version", "warnings", "identityStatus"])),
        bindings,
        reviewerReason: item(job, "reason"),
      };
    }
  }
  packet.task = OBJECTIVES[stage as string];
  if (artifact.manuscriptContext) {
    packet.manuscriptContext = manuscriptContext.catalog(artifact.manuscriptContext);
    if (artifact.manuscriptContext.blocks.length) specs.push({ name: "read_citation_context",
      description: "Read bounded original manuscript context after freezing claim components. Issued IDs resolve manuscript meaning only, never cited-source support. No new review pass or lookup.",
      parameters: obj({ ids: { type: "array", minItems: 1, maxItems: manuscriptContext.MAX_SELECTIONS,
        items: { ...IDENT, enum: artifact.manuscriptContext.blocks.map((b: Obj) => b.id) } } }) });
  }
  if (Object.hasOwn(artifact, "sources")) {
    [packet.sources, specs] = r.referenceSourceContract(artifact.sources, specs);
    for (const source of packet.sources) source.tableNavigation = { tool: "reference_tables", arguments: { sourceId: source.id, after: 0 } };
    if (stage === "assess") for (const source of packet.sources) source.entrypoint.requiresComponentPlan = !truthy(artifact.componentPlan);
  }
  if (stage !== "index") {
    packet.acquisition = flow.progress(state, job, link!);
    packet.phaseNotes = iterate(pget(job, "phaseNotes", [])).filter(n => same(item(n, "linkId"), linkId));
    packet.priorReadPassages = iterate(pget(job, "passages", [])).filter(p => same(item(p, "linkId"), linkId))
      .map(p => pick(p, ["sourceId", "blockId", "sourceHash", "locator"]));
    packet.rawResponses = raw.catalog(state, job, link!);
    if (stage === "prepare" || truthy(packet.rawResponses)) specs.splice(specs.length - 1, 0, ...fresh(raw.TOOLS));
  }
  if (stage === "assess" && job.concernPolicy === CONCERN_POLICY) {
    const spec = specs.find((t: Obj) => t.name === "save_reference_assessment")!;
    spec.parameters.properties.noQuestionReason = TEXT; // Optional except for contradicted + null.
    spec.description = spec.description.replace("Submit reason, limits, components and question only.",
      "Submit reason, limits, components, question and optionally noQuestionReason.") + " " + CONCERN_INSTRUCTION;
  }
  if (stage === "assess" && job.concernPolicy === EXCLUSIVE_POLICY) {
    const spec = specs.find((t: Obj) => t.name === "save_reference_assessment")!;
    const { question, ...properties } = spec.parameters.properties;
    spec.parameters = obj({ ...properties, concern: fresh(CHOICE_SCHEMA) });
    spec.description = "Save one comparison with reason, limits, every frozen component and exactly one concern choice. "
      + "Source evidence contains only offered selectionId values from current read_reference results; never retype quotes, offsets or referenceId. "
      + "The host derives verdicts and evidence unions. At most eight distinct source selections per reference; reuse is allowed across components. "
      + EXCLUSIVE_INSTRUCTION;
    packet.submissionInput = { policy: EXCLUSIVE_POLICY, instruction: EXCLUSIVE_INSTRUCTION };
  }
  if (stage === "assess" && job.componentUncertaintyPolicy === components.MEANING_UNCERTAINTY)
    specs.find((t: Obj) => t.name === "save_reference_assessment")!.description += " " + meaning.INSTRUCTION;
  if (stage === "assess" && job.evidenceInputPolicy)
    specs.find((t: Obj) => t.name === "save_reference_assessment")!.description += " " + selections.INPUT_INSTRUCTION;
  return {
    artifact,
    packet,
    contract: {
      version: CONTRACT, system: SYSTEM, tools: specs,
      execution: { ...executionPolicy(stage === "index" ? ["finish_reference_task"] : stage === "prepare" ? ["finish_reference_preparation"]
        : ["save_reference_assessment", "request_reference_materials"]),
        ...(stage === "assess" && job.componentUncertaintyPolicy ? { freshRetryAllowed: false } : {}) },
      skill: referenceSkill(),
    },
  };
}

function appendAbstract(state: Obj, c: Obj): void {
  const text = pget(c, "abstract");
  if (typeof text === "string" && 0 < cpLength(text) && cpLength(text) <= 40000) {
    const sid = concat("abstract-", item(c, "id"));
    if (!iterate(item(state, "sources")).some(p => same(item(p, "id"), sid))) {
      append(item(state, "sources"), {
        id: sid,
        candidateId: item(c, "id"),
        kind: "abstract",
        version: pget(c, "version"),
        warnings: ["초록 기반 잠정 검토입니다."],
        blocks: [{ id: "abstract", locator: "abstract", text }],
      });
    }
  }
}

const NAVIGATION = ["reference_outline", "search_reference", "read_reference", "reference_tables", "search_reference_page"];

/** The first plan path no lookup of this job attempted. */
function unattempted(state: Obj, job: Obj, plan: Obj[]): Obj | null {
  return find(plan, p => !iterate(item(state, "lookups")).some(lookup => same(item(lookup, "jobId"), item(job, "id"))
    && same(item(item(lookup, "request"), "url"), item(p, "url"))));
}

function agentToolCore(document: Obj, state: Obj, artifact: Obj, name: unknown, params: any): Obj {
  valid(document, state);
  const currentJob = jobOf(state, item(artifact, "jobId"));
  validateIndexSubmission(currentJob, artifact);
  components.validateUncertainty(currentJob, artifact);
  selections.validateInputPolicy(currentJob, artifact);
  validateConcernInput(currentJob, artifact);
  if (truthy(item(artifact, "done"))) throw new ReviewError("Phase already submitted");
  const assess = same(item(artifact, "stage"), "assess");
  if (assess && !same(pget(artifact, "evidenceContract"), selections.VERSION)) throw new ReviewError("Reference evidence contract changed; create a fresh phase");
  if (assess && !same(pget(artifact, "componentContract"), components.componentVersion(currentJob))) throw new ReviewError("Reference component contract changed; create a fresh phase");
  if (assess && !same(pget(artifact, "assessmentContract"), CONTRACT)) throw new ReviewError("Reference assessment contract changed; create a fresh phase");
  const task = agentTaskCore(document, state, item(artifact, "jobId"), item(artifact, "stage"), pget(artifact, "linkId"));
  if (assess && components.usesManuscriptContext(currentJob.componentUncertaintyPolicy)
    && !same(artifact.manuscriptContext, task.artifact.manuscriptContext)) throw new ReviewError("Frozen manuscript context changed");
  const spec = find(task.contract.tools, (t: Obj) => same(t.name, name));
  if (!spec) throw new ReviewError("Tool is outside this phase");
  if (assess && !truthy(pget(artifact, "componentPlan")) && name !== "register_reference_components" && name !== "request_reference_materials") {
    throw new ReviewError("Freeze claim components before source navigation or assessment");
  }
  if (name === "register_reference_components") {
    params = components.resolvePlan(document, jobOf(state, item(artifact, "jobId")), task.packet.claim, params);
  } else if (name === "reference_outline") {
    if (!sameKeys(params, ["sourceId", "after"]) || !isInt(item(params, "after"))) throw new ReviewError("Outline needs sourceId and integer offset");
    checkValue(item(params, "sourceId"), spec.parameters.properties.sourceId);
  } else if (raw.TOOLS.some(t => t.name === name)) {
    const job = jobOf(state, item(artifact, "jobId"));
    const row = raw.authorize(state, job, linkOf(job, item(artifact, "linkId")), name, params);
    return { state, artifact, result: {}, request: null, done: false, rawRequest: { jobId: item(row, "jobId"), id: item(row, "id") } };
  } else if (name === "resolve_reference") {
    if (!sameKeys(params, ["referenceId", "title", "author", "year"])) throw new ReviewError("Unexpected bibliographic fields");
    checkValue(item(params, "referenceId"), IDENT);
    for (const k of ["title", "author", "year"]) {
      const v = item(params, k);
      if (typeof v !== "string" || cpLength(v) > (k === "year" ? 4 : 300)) throw new ReviewError("Invalid bibliographic field");
    }
  } else if (name === "save_reference_assessment" && spec.parameters.properties.noQuestionReason
    && isDict(params) && !Object.hasOwn(params, "noQuestionReason")) {
    // The legacy scalar checker requires every schema property, even optional ones.
    // Exclude only this absent optional field for validation; never invent its rationale.
    checkValue(params, { ...spec.parameters, properties: Object.fromEntries(
      Object.entries(spec.parameters.properties).filter(([k]) => k !== "noQuestionReason")) });
  } else {
    checkValue(params, spec.parameters);
  }
  if (name === "save_reference_assessment" && currentJob.concernPolicy === EXCLUSIVE_POLICY) params = decodeConcern(params);
  if (name === "save_reference_assessment" && item(params, "question") !== null) {
    // The shared scalar checker does not interpret nullable JSON-schema types.
    // Explicitly validate the non-null branch before any state mutation.
    checkValue(params.question, TEXT);
  }
  state = fresh(state);
  artifact = fresh(artifact);
  const job = jobOf(state, item(artifact, "jobId"));
  let result: Obj = {}, request: Obj | null = null;
  if (name === "register_reference_components") {
    const link = linkOf(job, item(artifact, "linkId"));
    if (truthy(pget(artifact, "componentPlan")) || pyIn(item(link, "id"), pget(job, "componentPlans", {}))) throw new ReviewError("Claim component plan is immutable");
    if (truthy(item(artifact, "read"))) throw new ReviewError("Register claim components before reading source evidence");
    const plan = components.freeze(document, job, link, params);
    setItem(setdefault(job, "componentPlans", {}), item(link, "id"), plan);
    artifact.componentPlan = fresh(plan);
    result = { componentPlan: plan, adopted: false };
  } else if (name === "read_citation_context") {
    result = manuscriptContext.read(artifact, params.ids);
    const passages = setdefault(job, "manuscriptPassages", []);
    for (const b of manuscriptContext.receipts(artifact)) {
      if (!passages.some((p: Obj) => p.linkId === artifact.linkId && p.id === b.id && p.sourceHash === b.sourceHash))
        append(passages, { ...b, linkId: artifact.linkId });
    }
  } else if (NAVIGATION.includes(name as string)) {
    const source = find(iterate(item(artifact, "sources")), (p: Obj) => same(item(p, "id"), params.sourceId));
    if (source === null) throw new ReviewError("Source is outside the frozen task");
    const sourceBlocks: Obj[] = iterate(item(source, "blocks"));
    if (name === "reference_tables" || name === "search_reference_page") {
      result = navigation.navigate(source, name, params);
    } else if (name === "reference_outline") {
      const after = params.after;
      if (!isInt(after) || after < 0) throw new ReviewError("Invalid outline offset");
      result = {
        blocks: sourceBlocks.slice(after, after + 50).map(b => ({ ...spread(b), text: s.head(item(b, "text"), 100) })),
        total: sourceBlocks.length,
        next: after + 50 < sourceBlocks.length ? after + 50 : null,
        tables: navigation.navigate(source, "reference_tables", { after: 0 }),
      };
    } else if (name === "search_reference") {
      result = navigation.navigate(source, "search_reference_page", { ...params, after: 0 });
    } else {
      const ids: unknown[] = params.ids;
      const rows = sourceBlocks.filter(b => pyIn(item(b, "id"), ids));
      if (!rows.length || rows.length !== ids.length || rows.reduce((sum, b) => sum + len(item(b, "text")), 0) > 32000) {
        const known = pySet(sourceBlocks.map(b => item(b, "id")));
        throw new CorrectableToolInput("Read one to four existing unique blocks, at most 32000 characters", {
          sourceId: item(source, "id"),
          unknownIds: ids.filter(i => !known.has(key(i))),
          // A short source names its blocks; a long one is listed by its outline.
          ...(sourceBlocks.length <= 20 ? { blockIds: sourceBlocks.map(b => item(b, "id")) } : { outlineTool: "reference_outline" }),
        });
      }
      for (const b of rows) {
        const pair = [item(source, "id"), item(b, "id")];
        if (!pyIn(pair, item(artifact, "read"))) append(artifact.read, pair);
        if (artifact.stage === "index" && !pyIn(pair, item(job, "indexRead"))) append(job.indexRead, [source.id, b.id]);
        if (artifact.stage === "assess") {
          const pid = "passage-" + hashOf([item(artifact, "linkId"), item(artifact, "sourceHash"), source.id, b.id]).slice(0, 32);
          if (!iterate(pget(job, "passages", [])).some(p => same(item(p, "id"), pid))) {
            const position = sourceBlocks.findIndex(x => same(x, b));
            const neighbors = sourceBlocks.slice(Math.max(0, position - 1), position + 2);
            append(setdefault(job, "passages", []), {
              id: pid,
              linkId: artifact.linkId,
              sourceHash: artifact.sourceHash,
              sourceId: source.id,
              referenceId: item(source, "referenceId"),
              title: item(item(artifact, "referenceTitles"), item(source, "referenceId")),
              kind: item(source, "kind"),
              version: pget(source, "version"),
              blockId: b.id,
              locator: item(b, "locator"),
              text: item(b, "text"),
              origin: "read",
              context: neighbors.filter(n => !same(item(n, "id"), b.id)).map(n => ({
                id: n.id,
                locator: item(n, "locator"),
                text: s.head(item(n, "text"), 6000),
                position: sourceBlocks.findIndex(x => same(x, n)) < position ? "before" : "after",
                truncated: len(n.text) > 6000,
              })),
            });
          }
        }
      }
      result = { sourceId: source.id, blocks: artifact.stage === "assess" ? rows.map(b => selections.readBlock(artifact, source, b)) : rows };
    }
  } else if (name === "propose_reference_link") {
    if (!pyIn(["manuscript", params.claim.blockId], item(artifact, "read"))) {
      throw new CorrectableToolInput("Read the actual manuscript sentence first", { blockId: params.claim.blockId, readTool: "read_reference" });
    }
    r.quoteCheck(document, params.claim);
    const ids: unknown[] = params.referenceIds;
    if (!ids.length || pySet(ids).size !== ids.length) throw new ReviewError("Choose unique reference IDs");
    const known = iterate(item(job, "entries")).map(e => item(e, "reference_id"));
    if (ids.some(rid => !pyIn(rid, known))) {
      throw new CorrectableToolInput("Unknown reference", { unknownIds: ids.filter(i => !pyIn(i, known)), referenceIds: known });
    }
    const deferred = pget(job, "indexDeferred", []);
    if (!Array.isArray(item(job, "links")) || !Array.isArray(deferred)) throw new PyError("TypeError", "can only concatenate list to list");
    if ([...job.links, ...deferred].some(row => same(item(row, "id"), params.id))) throw new ReviewError("Duplicate citation link ID");
    const proposal = { ...params, actor: "model", version: 1 };
    if (len(job.links) >= INDEX_LINK_LIMIT) {
      append(setdefault(job, "indexDeferred", []), proposal);
      result = { deferred: params.id, reason: "index_capacity", reviewerConfirmed: false };
    } else {
      append(job.links, proposal);
      result = { saved: params.id, reviewerConfirmed: false };
    }
  } else if (name === "finish_reference_task" || name === "finish_reference_preparation") {
    // A genuine finish call must not launder link-shaped assistant prose into completion.
    // Rejection leaves both the index and all prior actual submissions unchanged.
    if (artifact.stage === "index" && job.indexSubmissionPolicy)
      job.indexSubmission = requireIndexSubmission(document, job, INDEX_LINK_LIMIT);
    Object.assign(job, { summary: params.summary, limits: params.limits });
    if (artifact.stage === "index") {
      job.indexFinished = true;
      job.indexStop = len(item(job, "links")) >= INDEX_LINK_LIMIT ? "capacity" : "model_finish";
    } else {
      const link = linkOf(job, item(artifact, "linkId"));
      if (same(pget(job, "flow"), flow.FLOW)) {
        const note = { stage: "prepare", linkId: item(link, "id"), ...params, interpretationVerified: false };
        append(setdefault(job, "phaseNotes", []), note);
        let pending: Obj | null = null;
        for (const q of [...iterate(pget(job, "materialRequests", []))].reverse()) {
          if (same(item(q, "linkId"), link.id) && !truthy(pget(q, "returnedForAssessment"))) { pending = q; break; }
        }
        const forced = flow.pendingReferences(state, job, link);
        const view = flow.progress(state, job, link, forced);
        if (truthy(view.nextActions)) {
          return { state, artifact, done: false, request: null, result: { outcome: "continue_required", acquisition: view } };
        }
        if (truthy(forced) || view.references.some((row: Obj) => !truthy(row.ready))) {
          const cp = flow.pause(state, job, link, "prepare", truthy(forced) ? "materials" : null,
            truthy(pending) ? item(pending!, "need") : "", params.summary);
          artifact.done = true;
          return { state, artifact, done: true, request: null, result: { outcome: "awaiting_user", checkpoint: cp } };
        }
        if (truthy(pending)) {
          pending!.returnedForAssessment = true;
          pending!.needVerified = false;
        }
      }
      if (!pyIn(artifact.linkId, item(job, "prepared"))) append(job.prepared, artifact.linkId);
    }
    artifact.done = true;
    result = params;
  } else if (name === "resolve_reference" || name === "get_reference_sources") {
    const link = linkOf(job, item(artifact, "linkId"));
    if (name === "resolve_reference") {
      // Resolving submits no evidence, so a wrong id is a correctable slip (docs/task-completion.md).
      if (!pyIn(params.referenceId, item(link, "referenceIds"))) {
        throw new CorrectableToolInput("Reference is outside this fixed citation", { referenceIds: iterate(item(link, "referenceIds")) });
      }
      const entry = r.entryOf(job, params.referenceId);
      const plan = s.plans(entry, params);
      const candidates: Obj[] = [];
      for (const lookup of iterate(item(state, "lookups"))) {
        if (!same(item(lookup, "jobId"), job.id)) continue;
        for (const c of iterate(pget(lookup, "candidates", []))) if (same(item(c, "referenceId"), params.referenceId)) candidates.push(c);
      }
      // Identity matching need not end source discovery after an API failure.
      request = unattempted(state, job, plan);
      result = { candidates, morePaths: request !== null };
    } else {
      const c = candidateOf(state, params.candidateId, job);
      const inherited = same(pget(pget(item(job, "bindings"), item(c, "referenceId"), {}), "candidateId"), item(c, "id"));
      if ((!same(item(c, "jobId"), item(job, "id")) && !inherited) || !pyIn(item(c, "referenceId"), item(link, "referenceIds"))) {
        throw new ReviewError("Candidate belongs to another task");
      }
      let binding = bindingFor(state, job, c);
      const previous = pget(job.bindings, c.referenceId);
      if (truthy(previous) && same(pget(previous, "status"), "reviewer_selected") && !same(item(previous, "candidateId"), c.id)) {
        // The reviewer's choice stands; the task continues with it instead of failing.
        throw new CorrectableToolInput(
          concat(concat(concat(concat("The reviewer selected candidate ", previous.candidateId), " for "), c.referenceId), "; request its sources with that candidateId."),
          { referenceId: c.referenceId, selectedCandidateId: previous.candidateId },
        );
      }
      if (truthy(previous) && same(pget(previous, "status"), "machine_match") && !same(item(previous, "candidateId"), c.id)
        && !same(item(binding, "status"), "machine_match")) {
        // An unconfirmed candidate never displaces a machine-identified one; alternate
        // copies of the identified work are offered separately (alternate_sources).
        throw new CorrectableToolInput(
          concat(concat(concat(c.referenceId, " is already identified as candidate "), previous.candidateId), "; request its sources or an offered alternate."),
          { referenceId: c.referenceId, identifiedCandidateId: previous.candidateId },
        );
      }
      if (truthy(previous) && same(pget(previous, "status"), "reviewer_selected") && same(item(previous, "candidateId"), c.id)) binding = previous;
      setItem(job.bindings, c.referenceId, binding);
      let plan = s.sourcePlan(c);
      // Metadata enrichment can precede matching; full text/OA requires a match.
      if (same(item(binding, "status"), "needs_confirmation")) plan = plan.filter(p => same(item(p, "kind"), "pubmed-record"));
      else appendAbstract(state, c);
      request = unattempted(state, job, plan);
      const locations: unknown[] = [];
      for (const lookup of iterate(item(state, "lookups"))) {
        if (!same(pget(item(lookup, "request"), "candidateId"), c.id)) continue;
        locations.push(...iterate(pget(lookup, "locations", [])));
      }
      result = {
        binding,
        sources: iterate(item(state, "sources")).filter(p => same(item(p, "candidateId"), c.id)).map(p => pick(p, ["id", "kind", "warnings", "version"])),
        locations,
        morePaths: request !== null,
      };
    }
    if (request !== null) {
      if (!greater(item(job, "networkLimit"), item(job, "networkCount"))) {
        request = null;
        Object.assign(result, { morePaths: false, limit: "학술 API 요청 한도에 도달했습니다." });
      } else {
        job.networkCount = plus(job.networkCount, 1);
        const record = { id: "lookup-" + (len(item(state, "lookups")) + 1), jobId: job.id, request, status: "running" };
        append(state.lookups, record);
        result.lookupId = record.id;
        request = record;
      }
    }
  } else if (name === "request_reference_materials") {
    const link = linkOf(job, item(artifact, "linkId"));
    const wanted = pySet(params.referenceIds), cited = pySet(iterate(item(link, "referenceIds")));
    if (![...wanted.keys()].every(k => cited.has(k)) || params.referenceIds.length !== wanted.size) {
      throw new ReviewError("Request materials only for unique references in this citation");
    }
    const requestNote = { linkId: item(link, "id"), ...params, sourceIds: iterate(item(artifact, "sources")).map(p => item(p, "id")) };
    append(setdefault(job, "materialRequests", []), requestNote);
    append(setdefault(job, "phaseNotes", []), { stage: "assess", ...requestNote, read: item(artifact, "read") });
    job.prepared = iterate(item(job, "prepared")).filter(lid => !same(lid, link.id));
    Object.assign(artifact, { done: true, transition: "prepare" });
    result = { outcome: "acquire_more", need: params.need };
  } else if (name === "save_reference_assessment") {
    const link = linkOf(job, item(artifact, "linkId"));
    const sources = item(artifact, "sources");
    const frozenPlan = pget(pget(job, "componentPlans", {}), item(link, "id"));
    if (!same(frozenPlan, pget(artifact, "componentPlan"))) throw new ReviewError("Frozen claim component plan changed");
    params = components.derive(artifact, link, params);
    if (!same(hashOf(sourcesOf(state, job, link)), item(artifact, "sourceHash"))) throw new ReviewError("Source bindings changed during assessment");
    if ([CONCERN_POLICY, EXCLUSIVE_POLICY].includes(job.concernPolicy)) params = concernDisposition(params, job.concernPolicy);
    const record = {
      ...params,
      questionContract: CONTRACT,
      evidenceContract: selections.VERSION,
      ...(job.evidenceInputPolicy ? { evidenceInputPolicy: job.evidenceInputPolicy } : {}),
      componentContract: components.componentVersion(job),
      ...(job.componentUncertaintyPolicy ? { componentUncertaintyPolicy: job.componentUncertaintyPolicy } : {}),
      componentPlan: fresh(frozenPlan),
      id: "assessment-" + (len(item(job, "assessments")) + 1),
      linkId: link.id,
      sourceHash: artifact.sourceHash,
      sources: iterate(sources).map(p => pick(p, ["id", "kind", "referenceId", "version", "identityStatus"])),
      read: item(artifact, "read"),
      ...(artifact.manuscriptContext ? { manuscriptContextScope: manuscriptContext.catalog(artifact.manuscriptContext),
        manuscriptRead: manuscriptContext.receipts(artifact) } : {}),
    };
    if (record.meaningPolicy === meaning.POLICY) record.meaningReview.assessmentHash = meaning.fingerprint(record);
    append(job.assessments, record);
    artifact.done = true;
    result = { saved: record.id, adopted: false };
    if (record.meaningPolicy === meaning.POLICY) result.meaningReview = fresh(record.meaningReview);
  }
  if (artifact.stage === "index") result.indexBatch = indexBatch(job);
  return { state, artifact, result, request, done: artifact.done };
}

/** a + b for Python numbers. */
function plus(a: unknown, b: number): number {
  if (typeof a !== "number" && typeof a !== "boolean") throw new PyError("TypeError", `unsupported operand type(s) for +=: '${typeName(a)}' and 'int'`);
  return Number(a) + b;
}

/** Read-only, paginated source receipts, independent of a completed assessment. */
export function agentPassages(document: Obj, state: Obj, jobId: unknown, linkId: unknown, after: unknown = 0): Obj {
  valid(document, state);
  const job = jobOf(state, jobId);
  const link = linkOf(job, linkId);
  if (!isInt(after) || after < 0) throw new ReviewError("Passage offset must be a nonnegative integer");
  const current = hashOf(sourcesOf(state, job, link));
  const rows: Obj[] = iterate(pget(job, "passages", [])).filter(p => same(item(p, "linkId"), linkId)).map(p => fresh(p));
  // Historical evaluations keep their exact saved quotes. Never invent old read receipts
  // or attach current-source context to an earlier assessment.
  if (!rows.length) {
    let record: Obj | null = null;
    for (const a of [...iterate(item(job, "assessments"))].reverse()) if (same(item(a, "linkId"), linkId)) { record = a; break; }
    if (truthy(record)) {
      const grouped = new Map<string, Obj>();
      for (const row of iterate(item(record!, "coverage"))) {
        for (const q of iterate(item(row, "evidence"))) {
          const k = JSON.stringify([key(item(row, "referenceId")), key(item(q, "sourceId")), key(item(q, "blockId"))]);
          if (grouped.has(k)) {
            const quotes = item(grouped.get(k), "quotes");
            if (!pyIn(item(q, "quote"), quotes)) append(quotes, q.quote);
            continue;
          }
          const found = find(iterate(item(record!, "sources")), (m: Obj) => same(item(m, "id"), q.sourceId));
          const meta = found === null ? {} : found;
          rows.push({
            ...spread(fresh(q)),
            id: "legacy-" + hashOf(q).slice(0, 32),
            linkId,
            referenceId: row.referenceId,
            title: item(r.entryOf(job, row.referenceId), "text"),
            kind: pget(meta, "kind"),
            version: pget(meta, "version"),
            sourceHash: item(record!, "sourceHash"),
            locator: q.blockId,
            text: item(q, "quote"),
            origin: "assessment",
            quotes: [q.quote],
            context: [],
          });
          grouped.set(k, rows[rows.length - 1]);
        }
      }
    }
  }
  for (const p of rows) setItem(p, "stale", !same(item(p, "sourceHash"), current));
  return {
    items: rows.slice(after, after + 4),
    total: rows.length,
    next: after + 4 < rows.length ? after + 4 : null,
    verification: verificationView(document, state, job, link, rows),
  };
}

/** Read-only facts, never infer that a model's prose or every claim is verified. */
function verificationView(document: Obj, state: Obj, job: Obj, link: Obj, passages: Obj[]): Obj {
  r.quoteCheck(document, item(link, "claim"));
  const block = first(blocks(document), b => same(b.id, item(link.claim, "blockId")));
  const quote: string = item(link.claim, "quote"), text: string = block.text;
  const start = cpFind(text, quote);
  const identities: Obj[] = [];
  for (const rid of iterate(item(link, "referenceIds"))) {
    const candidates: Obj[] = [];
    for (const lookup of iterate(item(state, "lookups"))) {
      for (const c of iterate(pget(lookup, "candidates", []))) {
        if (same(item(c, "jobId"), item(job, "id")) && same(item(c, "referenceId"), rid)) candidates.push(c);
      }
    }
    let fields: Obj;
    if (candidates.length) fields = item(candidates[0], "queryFields");
    else {
      const dois = pget(r.entryOf(job, rid), "dois");
      fields = { doi: item(truthy(dois) ? dois : [""], 0), title: "", author: "", year: "" };
    }
    const records = candidates.map(c => ({ ...spread(c), queriedDoi: pget(item(c, "queryFields"), "doi", "") }));
    identities.push({ referenceId: rid, ...compareIdentity(fields, records) });
  }
  return {
    version: "reference-verification-view-1",
    scope: {
      blockId: block.id, locator: block.locator, blockText: text,
      selectedQuote: quote, fullBlockSelected: text === quote,
      uniqueSelection: count(text, quote) === 1,
      before: cpSlice(text, 0, start), after: cpSlice(text, start + cpLength(quote)),
      semanticCoverage: "not_verified",
    },
    actualReadBlocks: passages.filter(p => same(pget(p, "origin"), "read")).map(p => pick(p, ["sourceId", "blockId", "locator", "stale"])),
    legacyQuoteOnly: passages.some(p => !same(pget(p, "origin"), "read")),
    modelExplanationVerified: false, componentVerification: "not_available",
    identities,
  };
}

/** A reviewer note is not a model verdict or an adoption; retain every version. */
export function agentNote(document: Obj, state: Obj, jobId: unknown, linkId: unknown, text: unknown): Obj {
  valid(document, state);
  const job = jobOf(state, jobId);
  linkOf(job, linkId);
  if (typeof text !== "string" || !strip(text) || cpLength(text) > 20000) {
    throw new ReviewError("A nonempty reviewer note up to 20000 characters is required");
  }
  state = fresh(state);
  const notes = setdefault(jobOf(state, jobId), "notes", []);
  append(notes, { id: "note-" + (len(notes) + 1), linkId, text });
  return state;
}

/** _request: a reserved lookup whose request is still exactly an allowed fixed operation. */
function requestOf(document: Obj, state: Obj, lookupId: unknown): Obj {
  valid(document, state);
  const record = find(iterate(item(state, "lookups")), (l: Obj) => same(item(l, "id"), lookupId));
  if (!truthy(record) || !same(item(record, "status"), "running")) throw new ReviewError("Lookup already attempted; no retry");
  const req = item(record, "request"), job = jobOf(state, item(record, "jobId"));
  const plan = same(item(req, "kind"), "metadata")
    ? s.plans(r.entryOf(job, item(req, "referenceId")), item(req, "fields"))
    : s.sourcePlan(candidateOf(state, item(req, "candidateId"), job));
  if (!pyIn(req, plan) || !same(item(job, "status"), "running") || greater(item(job, "networkCount"), item(job, "networkLimit"))) {
    throw new ReviewError("Scholarly request differs from its allowed operation");
  }
  return record;
}

/** The one network request: scholarly.execute of the revalidated reserved plan. */
export function agentFetch(document: Obj, state: Obj, lookupId: unknown): Promise<Obj> {
  const record = requestOf(document, state, lookupId);
  return s.execute(item(record, "request"));
}

/** Host supplies only an authorized saved envelope; never a model-provided path/body. */
function agentReadResponseCore(document: Obj, state: Obj, artifact: Obj, name: unknown, params: any, response: unknown): Obj {
  valid(document, state);
  const currentJob = jobOf(state, item(artifact, "jobId"));
  components.validateUncertainty(currentJob, artifact);
  selections.validateInputPolicy(currentJob, artifact);
  validateConcernInput(currentJob, artifact);
  if (same(item(artifact, "stage"), "assess") && (!same(pget(artifact, "componentContract"), components.componentVersion(currentJob))
    || !same(pget(artifact, "assessmentContract"), CONTRACT) || !truthy(pget(artifact, "componentPlan")))) {
    throw new ReviewError("Freeze claim components under the current contract before raw reads");
  }
  const task = agentTaskCore(document, state, item(artifact, "jobId"), item(artifact, "stage"), pget(artifact, "linkId"));
  if (truthy(item(artifact, "done")) || !task.contract.tools.some((t: Obj) => same(t.name, name))) {
    throw new ReviewError("Raw read is outside the active phase");
  }
  if (components.usesManuscriptContext(currentJob.componentUncertaintyPolicy)
    && !same(artifact.manuscriptContext, task.artifact.manuscriptContext)) throw new ReviewError("Frozen manuscript context changed");
  const job = jobOf(state, item(artifact, "jobId"));
  const record = raw.authorize(state, job, linkOf(job, item(artifact, "linkId")), name, params);
  const [result, receipt] = raw.readResponse(record, name, params, response);
  state = fresh(state);
  artifact = fresh(artifact);
  Object.assign(receipt, { stage: artifact.stage, linkId: artifact.linkId });
  append(setdefault(jobOf(state, artifact.jobId), "rawReads", []), receipt);
  return { state, artifact, result, done: false };
}

const PYTHON_PREFIX = /^(KeyError|ValueError|TypeError|AttributeError): ([\s\S]*)$/;
/**
 * Whether agent_lookup_result's `except (ValueError, KeyError, TypeError, AttributeError,
 * ParseError, DefusedXmlException, ReviewError)` catches e: scholarly's PyErrors by their Python
 * class (contractError; IndexError, StopIteration and OverflowError pass through), and the plain
 * errors python-values and reference-review throw for the same Python classes (a KeyError's or
 * TypeError's message prefix, a JavaScript TypeError, contentHash's UnicodeEncodeError).
 */
function lookupCaught(e: unknown): boolean {
  if (contractError(e)) return true;
  if (e instanceof PyError || !(e instanceof Error)) return false;
  return e instanceof TypeError || PYTHON_PREFIX.test(e.message) || e.message.startsWith("'utf-8' codec can't encode");
}
/** str(exc) for a caught error. */
function pythonText(e: Error): string {
  if (e instanceof PyError || e instanceof ReviewError) return e.message;
  const m = PYTHON_PREFIX.exec(e.message);
  return m ? m[2] : e.message;
}

export function agentLookupResult(document: Obj, state: Obj, lookupId: unknown, response: any): Obj {
  requestOf(document, state, lookupId);
  state = fresh(state);
  const record = first(item(state, "lookups"), l => same(item(l, "id"), lookupId));
  const req = item(record, "request"), job = jobOf(state, item(record, "jobId"));
  record.status = item(response, "outcome");
  if (!isDict(response)) throw new PyError("AttributeError", `'${typeName(response)}' object has no attribute 'items'`);
  record.response = Object.fromEntries(Object.entries(response).filter(([k]) => k !== "body"));
  const body = pget(response, "body", "");
  if (typeof body !== "string") throw new PyError("AttributeError", `'${typeName(body)}' object has no attribute 'encode'`);
  encodable(body);
  record.bodySha256 = createHash("sha256").update(body, "utf8").digest("hex");
  if (same(item(response, "outcome"), "complete")) {
    try {
      if (same(item(req, "kind"), "metadata")) {
        const candidates = s.normalize(item(req, "provider"), item(response, "body"));
        for (const c of candidates) {
          Object.assign(c, { referenceId: item(req, "referenceId"), queryFields: item(req, "fields"), jobId: item(job, "id") });
          c.id = "candidate-" + hashOf([item(c, "id"), item(req, "referenceId"), item(job, "id")]).slice(0, 24);
        }
        record.candidates = candidates;
        record.status = candidates.length ? "candidates" : "empty";
        const bindings = item(job, "bindings");
        if (!isDict(bindings)) throw new PyError("AttributeError", `'${typeName(bindings)}' object has no attribute 'items'`);
        for (const rid of Object.keys(bindings)) {
          if (same(item(bindings[rid], "status"), "machine_match")) {
            bindings[rid] = bindingFor(state, job, candidateOf(state, item(bindings[rid], "candidateId"), job));
          }
        }
      } else {
        const c = candidateOf(state, item(req, "candidateId"), job);
        const parsed = s.sourceResult(req, item(response, "body"), c);
        if (truthy(pget(parsed, "candidate"))) {
          Object.assign(c, spread(parsed.candidate));
          const previous = pget(item(job, "bindings"), item(c, "referenceId"), {});
          const kept = same(pget(previous, "status"), "reviewer_selected") && same(item(previous, "candidateId"), item(c, "id"));
          setItem(job.bindings, c.referenceId, kept ? previous : bindingFor(state, job, c));
          if (same(item(item(job.bindings, c.referenceId), "status"), "machine_match")) appendAbstract(state, c);
        }
        if (truthy(pget(parsed, "blocks"))) {
          append(item(state, "sources"), {
            id: "fulltext-" + hashOf([item(c, "id"), lookupId]).slice(0, 32),
            candidateId: c.id,
            version: pget(c, "version"),
            ...parsed,
          });
        }
        Object.assign(record, Object.fromEntries(Object.entries(parsed).filter(([k]) => k !== "blocks" && k !== "candidate")));
      }
    } catch (e) {
      if (!lookupCaught(e)) throw e;
      record.status = "response_contract_error";
      record.error = pythonText(e as Error);
    }
  }
  return markStale(state);
}

export function agentFinish(document: Obj, state: Obj, jobId: unknown, status: unknown, error: unknown = ""): Obj {
  valid(document, state);
  if (!pyIn(status, ["complete", "failed", "stopped"])) throw new ReviewError("Invalid job status");
  state = fresh(state);
  const job = jobOf(state, jobId);
  validateIndexSubmission(job);
  components.validateUncertainty(job);
  selections.validateInputPolicy(job);
  validateConcernInput(job);
  if (status === "complete" && job.indexSubmissionPolicy && job.indexStop === "model_finish")
    requireIndexSubmission(document, job, INDEX_LINK_LIMIT);
  if (status === "complete" && !same(item(job, "status"), "running")) throw new ReviewError("A completed job cannot skip a waiting/failed checkpoint");
  if (status === "complete" && (!truthy(item(job, "indexFinished")) || iterate(item(job, "links")).some(link =>
    !pyIn(item(link, "id"), pget(job, "deferredLinks", [])) && !unchecked(job, item(link, "id"))
    && !iterate(item(job, "assessments")).some(a => same(item(a, "linkId"), link.id))))) {
    throw new ReviewError("A completed job must finish each proposed citation comparison");
  }
  Object.assign(job, { status, error: cpSlice(str(error), 0, 4000) });
  return state;
}

const unchecked = (job: Obj, linkId: unknown) => iterate(pget(job, "uncheckedLinks", [])).some(u => same(item(u, "linkId"), linkId));

/**
 * Host-only: a citation link whose comparison could not finish is left unchecked, with the reason,
 * and the job goes on to the next link. Nothing from the failed attempt is accepted as an
 * assessment; the reviewer sees the link as not checked. Never a model tool.
 */
export function agentLeaveUnchecked(document: Obj, state: Obj, jobId: unknown, linkId: unknown, stage: unknown, reason: unknown): Obj {
  valid(document, state);
  state = fresh(state);
  const job = jobOf(state, jobId);
  if (!same(pget(job, "flow"), flow.FLOW) || !same(item(job, "status"), "running") || !pyIn(stage, ["prepare", "assess"])
    || !truthy(item(job, "indexFinished"))) {
    throw new ReviewError("Only an active indexed current-contract job can leave a citation unchecked");
  }
  const link = linkOf(job, linkId);
  if (pyIn(link.id, pget(job, "deferredLinks", [])) || unchecked(job, link.id)
    || iterate(item(job, "assessments")).some(a => same(item(a, "linkId"), link.id))) {
    throw new ReviewError("This citation is already assessed, deferred or unchecked");
  }
  if (typeof reason !== "string" || !strippedLength(reason)) throw new ReviewError("An unchecked citation needs its reason");
  append(setdefault(job, "uncheckedLinks", []), { linkId: link.id, stage, reason: cpSlice(reason, 0, 4000) });
  return state;
}

/**
 * Host-only: an index phase that failed after admitting citations ends there, so those citations
 * are still compared. The job records that the index stopped on an error and is incomplete.
 */
export function agentCloseIndex(document: Obj, state: Obj, jobId: unknown, reason: unknown): Obj {
  valid(document, state);
  state = fresh(state);
  const job = jobOf(state, jobId);
  if (!same(pget(job, "flow"), flow.FLOW) || !same(item(job, "status"), "running") || truthy(item(job, "indexFinished"))
    || !len(item(job, "links")) || typeof reason !== "string" || !strippedLength(reason)) {
    throw new ReviewError("Only an unfinished index with admitted citations can be closed after an error");
  }
  // indexStop "error" tells the reviewer the index is incomplete (summary and limits are each phase's own).
  Object.assign(job, { indexFinished: true, indexStop: "error", indexError: cpSlice(reason, 0, 4000) });
  return state;
}

/** Host-only budget checkpoint. Not a failure or permission refill. */
export function agentWait(document: Obj, state: Obj, jobId: unknown, stage: unknown, linkId: unknown = null): Obj {
  valid(document, state);
  state = fresh(state);
  const job = jobOf(state, jobId);
  if (!same(pget(job, "flow"), flow.FLOW) || !same(item(job, "status"), "running") || !pyIn(stage, ["index", "prepare", "assess"])) {
    throw new ReviewError("Only an active current-contract job can wait");
  }
  const link = truthy(linkId) ? linkOf(job, linkId) : null;
  flow.pause(state, job, link, stage, "budget");
  return state;
}

function agentProgressCore(document: Obj, state: Obj, jobId: unknown, linkId: unknown): Obj {
  valid(document, state);
  const job = jobOf(state, jobId);
  return flow.progress(state, job, linkOf(job, linkId));
}

/** Reuse ready registered sources, never model interpretation or old assessment reads. */
export function agentPrepareHandoff(document: Obj, state: Obj, jobId: unknown, linkId: unknown): Obj {
  valid(document, state);
  let job = jobOf(state, jobId);
  if (!same(item(job, "status"), "running") || !same(pget(job, "contract"), CONTRACT)
    || !same(pget(job, "flow"), flow.FLOW) || !truthy(item(job, "indexFinished"))) {
    throw new ReviewError("Source handoff needs an active indexed current-contract job");
  }
  const link = linkOf(job, linkId);
  if (pyIn(linkId, item(job, "prepared"))) return { state, ready: true, changed: false };
  const pending = iterate(pget(job, "materialRequests", [])).some(q => same(item(q, "linkId"), linkId) && !truthy(pget(q, "returnedForAssessment")));
  if (pending) return { state, ready: false, changed: false };
  const view = flow.progress(state, job, link);
  if (truthy(view.nextActions) || view.references.some((row: Obj) => !truthy(row.ready))) return { state, ready: false, changed: false };
  state = fresh(state);
  job = jobOf(state, jobId);
  append(item(job, "prepared"), linkId);
  const note = {
    stage: "prepare", linkId, actor: "host",
    origin: "registered_source_handoff",
    sourceIds: view.references.flatMap((row: Obj) => row.sources.map((source: Obj) => source.id)),
    summary: "동일성 연결과 확보된 출처를 재사용해 별도 대조 단계로 넘깁니다.",
    limits: "자료 준비 상태만 확인합니다. "
      + "실제 열람·의미 지지는 새 대조에서 확인해야 합니다.",
    interpretationVerified: false,
  };
  append(setdefault(job, "phaseNotes", []), note);
  return { state, ready: true, changed: true, result: note };
}

export function agentResume(document: Obj, state: Obj, jobId: unknown, checkpointId: unknown): Obj {
  valid(document, state);
  if (!same(pget(jobOf(state, jobId), "contract"), CONTRACT)) throw new ReviewError("Reference job contract changed; start a fresh job");
  state = fresh(state);
  flow.resume(jobOf(state, jobId), state, checkpointId);
  return state;
}

/** Reviewer-only explicit narrowing/deferral. Never a model tool. */
export function agentCheckpointAction(document: Obj, state: Obj, jobId: unknown, checkpointId: unknown, choice: unknown, reason: unknown): Obj {
  valid(document, state);
  state = fresh(state);
  const job = jobOf(state, jobId);
  const cp = pget(job, "checkpoint");
  if (!same(item(job, "status"), "awaiting_user") || !truthy(cp) || !same(item(cp, "id"), checkpointId)
    || truthy(pget(cp, "resolution"))
    || !pyIn(choice, ["defer", "use_available", "stop"]) || !pyIn(choice, item(cp, "actions"))
    || typeof reason !== "string" || !(0 < strippedLength(reason) && strippedLength(reason) <= 4000)) {
    throw new ReviewError("A current checkpoint, permitted choice and reviewer reason are required");
  }
  if (choice === "stop") {
    job.status = "stopped";
    cp.status = "closed";
  } else if (choice === "defer") {
    if (!pyIn(item(cp, "linkId"), item(job, "deferredLinks"))) append(job.deferredLinks, cp.linkId);
  } else {
    if (same(item(cp, "kind"), "identity") && iterate(item(linkOf(job, item(cp, "linkId")), "referenceIds")).some(rid =>
      !truthy(pget(item(job, "bindings"), rid)) || same(item(item(job.bindings, rid), "status"), "needs_confirmation"))) {
      throw new ReviewError("Resolve identity before narrowing the source scope");
    }
    setItem(setdefault(job, "scopeOverrides", {}), cp.linkId, reason);
    for (const pending of iterate(pget(job, "materialRequests", []))) {
      if (same(item(pending, "linkId"), cp.linkId)) {
        pending.returnedForAssessment = true;
        pending.needVerified = false;
      }
    }
  }
  Object.assign(cp, { resolution: choice, reviewerReason: reason });
  Object.assign(first(item(job, "checkpoints"), row => same(item(row, "id"), cp.id)), cp);
  return state;
}

export function agentDecide(document: Obj, state: Obj, jobId: unknown, assessmentId: unknown, status: unknown, reason: unknown): Obj {
  valid(document, state);
  const job = jobOf(state, jobId);
  const record = find(iterate(item(job, "assessments")), (a: Obj) => same(item(a, "id"), assessmentId));
  if (!truthy(record) || !pyIn(status, ["adopt", "reject"]) || typeof reason !== "string"
    || !(0 < strippedLength(reason) && strippedLength(reason) <= 20000)) {
    throw new ReviewError("An existing assessment and explicit reviewer reason are required");
  }
  if (status === "adopt" && !same(item(record, "sourceHash"), hashOf(sourcesOf(state, job, linkOf(job, item(record, "linkId")))))) {
    throw new ReviewError("Source binding changed; reassessment required");
  }
  if (status === "adopt" && record.meaningReview?.questionHeld)
    throw new ReviewError("Confirm the proposed manuscript interpretations before adopting this held citation objection");
  state = fresh(state);
  append(item(state, "decisions"), { jobId, assessmentId, status, reason });
  return state;
}

/** Reviewer-only, no inference: release/reject an interpretation-dependent draft, not adoption. */
export function agentMeaningDecision(document: Obj, state: Obj, jobId: unknown, assessmentId: unknown,
  assessmentHash: unknown, status: unknown, reason: unknown): Obj {
  valid(document, state);
  const job = jobOf(state, jobId), record = job.assessments.find((a: Obj) => a.id === assessmentId);
  if (!record || job.status === "running") throw new ReviewError("Choose a saved assessment after the active citation task finishes");
  if (record.sourceHash !== hashOf(sourcesOf(state, job, linkOf(job, record.linkId))))
    throw new ReviewError("Source binding changed; cannot confirm a stale interpretation");
  const next = meaning.decide(record, assessmentHash, status, reason);
  state = fresh(state);
  jobOf(state, jobId).assessments[job.assessments.indexOf(record)] = next;
  const decisions = state.meaningDecisions ??= [];
  decisions.push({ jobId, assessmentId, assessmentHash, status, reason, actor: "reviewer", version: decisions.length + 1 });
  return state;
}

export function agentChoose(document: Obj, state: Obj, jobId: unknown, candidateId: unknown, reason: unknown): Obj {
  valid(document, state);
  state = fresh(state);
  const job = jobOf(state, jobId);
  const c = candidateOf(state, candidateId, job);
  const inherited = same(pget(pget(item(job, "bindings"), item(c, "referenceId"), {}), "candidateId"), candidateId);
  if ((!same(item(c, "jobId"), jobId) && !inherited) || typeof reason !== "string"
    || !(0 < strippedLength(reason) && strippedLength(reason) <= 4000)) {
    throw new ReviewError("Select this job candidate with an explicit reviewer reason");
  }
  const chosen = { ...bindingOf(job, c), status: "reviewer_selected", reason };
  setItem(item(job, "bindings"), item(c, "referenceId"), chosen);
  appendAbstract(state, c);
  return markStale(state);
}

/** Accept only a host-registered PDF after explicit reviewer identity confirmation. */
export function agentAttachPdf(document: Obj, state: Obj, jobId: unknown, referenceId: unknown, pdf: any, reason: unknown): Obj {
  valid(document, state);
  state = fresh(state);
  const job = jobOf(state, jobId);
  r.entryOf(job, referenceId);
  if (!same(item(pdf, "referenceId"), referenceId) || !truthy(item(pdf, "blocks")) || typeof reason !== "string"
    || !(0 < strippedLength(reason) && strippedLength(reason) <= 4000)) {
    throw new ReviewError("Confirm this attached PDF identity with a reason");
  }
  const binding = pget(item(job, "bindings"), referenceId);
  const cid = truthy(binding) ? item(binding, "candidateId") : concat("uploaded-", item(pdf, "id"));
  setItem(job.bindings, referenceId, {
    candidateId: cid,
    status: "reviewer_selected",
    reason,
    title: item(r.entryOf(job, referenceId), "text"),
    version: "reviewer-attached PDF",
  });
  const sid = "pdf-" + hashOf([item(pdf, "sha256"), cid]).slice(0, 48);
  if (!iterate(item(state, "sources")).some(p => same(item(p, "id"), sid))) {
    append(state.sources, {
      id: sid,
      candidateId: cid,
      kind: "uploaded_pdf",
      version: "reviewer-attached PDF",
      warnings: item(pdf, "warnings"),
      blocks: item(pdf, "blocks"),
    });
  }
  return markStale(state);
}

const has = (kw: Obj, k: string, fallback: unknown) => Object.hasOwn(kw, k) ? kw[k] : fallback;

/**
 * The 18 agent_* sidecar methods. agent_fetch is the only one that performs a network request
 * (it returns the Promise of scholarly.execute); none parses a PDF (agent_attach_pdf receives the
 * blocks reference_review's attach parsed).
 */
export const methods: Record<string, { params: string[]; run: (kw: Record<string, any>) => unknown }> = {
  agent_start: { params: ["document", "state", "job_id", "entries", "prior_job", "link_id", "reason", "concern_policy"],
    run: kw => agentStart(kw.document, kw.state, kw.job_id, kw.entries, has(kw, "prior_job", null), has(kw, "link_id", null), has(kw, "reason", ""), has(kw, "concern_policy", null)) },
  agent_task: { params: ["document", "state", "job_id", "stage", "link_id", "language"],
    run: kw => agentTask(kw.document, kw.state, kw.job_id, kw.stage, has(kw, "link_id", null), has(kw, "language", "ko")) },
  agent_tool: { params: ["document", "state", "artifact", "name", "params", "language"],
    run: kw => agentTool(kw.document, kw.state, kw.artifact, kw.name, kw.params, has(kw, "language", "ko")) },
  agent_fetch: { params: ["document", "state", "lookup_id"], run: kw => agentFetch(kw.document, kw.state, kw.lookup_id) },
  agent_lookup_result: { params: ["document", "state", "lookup_id", "response"],
    run: kw => agentLookupResult(kw.document, kw.state, kw.lookup_id, kw.response) },
  agent_finish: { params: ["document", "state", "job_id", "status", "error"],
    run: kw => agentFinish(kw.document, kw.state, kw.job_id, kw.status, has(kw, "error", "")) },
  agent_decide: { params: ["document", "state", "job_id", "assessment_id", "status", "reason"],
    run: kw => agentDecide(kw.document, kw.state, kw.job_id, kw.assessment_id, kw.status, kw.reason) },
  agent_choose: { params: ["document", "state", "job_id", "candidate_id", "reason"],
    run: kw => agentChoose(kw.document, kw.state, kw.job_id, kw.candidate_id, kw.reason) },
  agent_attach_pdf: { params: ["document", "state", "job_id", "reference_id", "pdf", "reason"],
    run: kw => agentAttachPdf(kw.document, kw.state, kw.job_id, kw.reference_id, kw.pdf, kw.reason) },
  agent_index_handoff: { params: ["document", "state", "artifact", "language"],
    run: kw => agentIndexHandoff(kw.document, kw.state, kw.artifact, has(kw, "language", "ko")) },
  agent_passages: { params: ["document", "state", "job_id", "link_id", "after"],
    run: kw => agentPassages(kw.document, kw.state, kw.job_id, kw.link_id, has(kw, "after", 0)) },
  agent_note: { params: ["document", "state", "job_id", "link_id", "text"],
    run: kw => agentNote(kw.document, kw.state, kw.job_id, kw.link_id, kw.text) },
  agent_read_response: { params: ["document", "state", "artifact", "name", "params", "response", "language"],
    run: kw => agentReadResponse(kw.document, kw.state, kw.artifact, kw.name, kw.params, kw.response, has(kw, "language", "ko")) },
  agent_leave_unchecked: { params: ["document", "state", "job_id", "link_id", "stage", "reason"],
    run: kw => agentLeaveUnchecked(kw.document, kw.state, kw.job_id, kw.link_id, kw.stage, kw.reason) },
  agent_close_index: { params: ["document", "state", "job_id", "reason"],
    run: kw => agentCloseIndex(kw.document, kw.state, kw.job_id, kw.reason) },
  agent_wait: { params: ["document", "state", "job_id", "stage", "link_id"],
    run: kw => agentWait(kw.document, kw.state, kw.job_id, kw.stage, has(kw, "link_id", null)) },
  agent_resume: { params: ["document", "state", "job_id", "checkpoint_id"],
    run: kw => agentResume(kw.document, kw.state, kw.job_id, kw.checkpoint_id) },
  agent_checkpoint_action: { params: ["document", "state", "job_id", "checkpoint_id", "choice", "reason"],
    run: kw => agentCheckpointAction(kw.document, kw.state, kw.job_id, kw.checkpoint_id, kw.choice, kw.reason) },
  agent_progress: { params: ["document", "state", "job_id", "link_id", "language"],
    run: kw => agentProgress(kw.document, kw.state, kw.job_id, kw.link_id, has(kw, "language", "ko")) },
  agent_prepare_handoff: { params: ["document", "state", "job_id", "link_id"],
    run: kw => agentPrepareHandoff(kw.document, kw.state, kw.job_id, kw.link_id) },
  agent_meaning_decision: { params: ["document", "state", "job_id", "assessment_id", "assessment_hash", "status", "reason"],
    run: kw => agentMeaningDecision(kw.document, kw.state, kw.job_id, kw.assessment_id, kw.assessment_hash, kw.status, kw.reason) },
};

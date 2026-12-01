/** Stage 6a against the Python core: passage_review's single prose traversal, here and in crp_core. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { oracleRaw, python, repo } from "./oracle.ts";
import { CorrectableToolInput, ReviewError } from "./errors.ts";
import { dumps } from "./compat/json.ts";
import { HOST_TEXT_EN, UNREPORTED_LIMITS, UNREPORTED_LIMITS_EN, methods, passageContract, splitlinesKeepends } from "./passage-review.ts";

type Obj = Record<string, any>;
type Got = { json?: string; value?: any; error?: string; type?: string; details?: string };

const has = (kw: Obj, k: string, fallback: unknown) => Object.hasOwn(kw, k) ? kw[k] : fallback;
// passage_contract is not a sidecar method, but every open_unit reply carries it: compare it directly too.
const TABLE: Record<string, (typeof methods)[string]> = {
  ...methods,
  passage_contract: { params: ["mode", "language"], run: kw => passageContract(has(kw, "mode", "scan"), has(kw, "language", "ko")) },
};
const text = (v: unknown) => dumps(v, { ensureAscii: false });
/** What a caller sees: Python's JSON bytes for a result; for an error its type and message (and details). */
function mine(fn: string, kw: Obj): Got {
  try {
    const value: any = TABLE[fn].run(structuredClone(kw));
    // Reconstruct a Python-era job for the immutable historical trajectory, not a new
    // protocol-99 job. Current ownership transitions have dedicated core/native tests.
    if (fn === "passage_start") for (const j of value.jobs) delete j.citationOwnershipPolicy;
    return { json: text(value), value };
  } catch (e) {
    if (e instanceof CorrectableToolInput) return { error: e.message, type: "CorrectableToolInput", details: text(e.details) };
    if (e instanceof ReviewError) return { error: e.message, type: "ReviewError" };
    return { type: "other" };
  }
}
const theirs = (r: any): Got => "json" in r ? { json: r.json }
  : r.type === "CorrectableToolInput" ? { error: r.error, type: r.type, details: text(r.details) }
    : r.type === "ReviewError" ? { error: r.error, type: r.type } : { type: "other" };

let compared = 0;
/** A trajectory: each call runs here at once, and check() sends every call to Python in one batch. */
class Run {
  private steps: { fn: string; kw: Obj; got: Got; label: string }[] = [];
  call(fn: string, kw: Obj, label = fn): Got {
    const got = mine(fn, kw);
    this.steps.push({ fn, kw, got, label: `${this.steps.length} ${label}` });
    return got;
  }
  ok(fn: string, kw: Obj, label = fn): any {
    const got = this.call(fn, kw, label);
    assert.ok("json" in got, `${label}: ${got.error ?? got.type}`);
    return got.value;
  }
  fails(fn: string, kw: Obj, error: string | null, label = `${fn} ${error}`, type = "ReviewError"): Got {
    const got = this.call(fn, kw, label);
    assert.ok(!("json" in got), `${label} should fail`);
    if (error !== null) assert.deepEqual([got.type, got.error], [type, error], label);
    else assert.equal(got.type, "other", label);
    return got;
  }
  check(): void {
    const want = oracleRaw(this.steps.map(s => ({ op: "core", module: "passage_review", function: s.fn, args: [], kwargs: s.kw }))).map(theirs);
    this.steps.forEach((s, i) => {
      const { value: _value, ...got } = s.got;
      assert.deepEqual(got, want[i], s.label);
    });
    compared += this.steps.length;
  }
}

/** document(...rows) as the Python tests build it: seg-00001, …; a row may name its own id. */
function document(rows: ([string, string] | [string, string, string])[], sha256 = "ab".repeat(32)): Obj {
  return {
    source_id: "manuscript", path: "/synthetic/manuscript.md", sha256, format: "markdown", page_count: null, warnings: [],
    segments: rows.map((row, i) => ({ segment_id: row[2] ?? `seg-${String(i + 1).padStart(5, "0")}`, locator: `paragraph:${i + 1}`, kind: row[0], text: row[1] })),
  };
}
const last = (rows: any[]) => rows[rows.length - 1];
const MULTILINE = "첫 줄 😀 기관은 조명을 설치해야 한다.\r\n둘째 줄: 단 예산이 허락하면.\r셋째\x0b넷째 다섯째 Café\x85여섯째 하ᅡ\n\n   \n일곱째 줄의 결론.\n";

// Synthetic manuscript: ids "2" and "10", headings, a multi-line block with every Python line break,
// astral and combining text, more than 256 lines, a table, a footnote, page blocks and references.
const ROWS: ([string, string] | [string, string, string])[] = [
  ["paragraph", "Abstract:", "s1"],
  ["paragraph", "요약 주장: 기관은 조명을 설치해야 한다 😀.", "s2"],
  ["heading", "1. 서론", "s3"],
  ["paragraph", MULTILINE, "2"],
  ["paragraph", "사고 통계는 조명이 부족한 곳에서 높다 — 🧪 실험 결과. Straße STRASSE", "10"],
  ["table_row", "2 | 3 | 조명", "s6"],
  ["footnote", "각주: 조명 비용은 낮다고 저자는 답한다.", "s7"],
  ["heading", "2. 방법", "s8"],
  ["paragraph", Array.from({ length: 300 }, (_, i) => `줄 ${i} 조명`).join("\n"), "s9"],
  ["page", "쪽 3: 그러므로 지방정부도 같은 의무를 진다. 🙂", "s10"],
  ["image", "그림 1", "s11"],
  ["paragraph", "", "s12"],
  ["heading", "참고문헌", "s13"],
  ["paragraph", "문헌 항목 1. 조명 연구.", "s14"],
  ["heading", "부록", "s15"],
  ["paragraph", "부록 서술: 시민은 감시할 권리가 있다.", "s16"],
];
const doc = document(ROWS, "cd".repeat(32));

test("the contract and the packaged skill match the Python core's, ko and en", () => {
  const run = new Run();
  for (const kw of [{}, { mode: "scan" }, { mode: "reconsider" }, { language: "en" }, { mode: "reconsider", language: "en" }, { mode: "x" }, { mode: null }]) {
    run.ok("passage_contract", kw, `contract ${JSON.stringify(kw)}`);
  }
  run.fails("passage_contract", { language: "fr" }, "unsupported review language 'fr'");
  run.fails("passage_contract", { language: null }, "unsupported review language None");
  run.check();
  for (const [language, file] of [["ko", "SKILL.md"], ["en", "SKILL.en.md"]]) {
    const skill = passageContract("scan", language).skill;
    const bytes = fs.readFileSync(path.join(repo, "src/core/resources/skills/passage-review", file));
    assert.equal(skill.content, bytes.toString("utf8"));
    assert.equal(skill.sha256, createHash("sha256").update(bytes).digest("hex"));
    assert.equal(skill.filePath, `/articlereviewer/skills/passage-review/${file}`);
    assert.equal(skill.name, "passage-review");
  }
  // A caller cannot change the module's schemas through a reply.
  passageContract().tools[0].parameters.required.push("x");
  assert.deepEqual(passageContract().tools[0].parameters.required, []);
  const constants = JSON.parse(python(["-c", "import json; from crp_core import passage_review as p; "
    + "print(json.dumps([p.HOST_TEXT_EN, p.UNREPORTED_LIMITS, p.UNREPORTED_LIMITS_EN], ensure_ascii=False))"]));
  assert.equal(dumps(constants[0], { ensureAscii: false }), dumps(HOST_TEXT_EN, { ensureAscii: false }));
  assert.deepEqual(constants.slice(1), [UNREPORTED_LIMITS, UNREPORTED_LIMITS_EN]);
});

test("splitlines(keepends=True) as Python breaks lines", () => {
  assert.deepEqual(splitlinesKeepends(""), []);
  assert.deepEqual(splitlinesKeepends("a"), ["a"]);
  assert.deepEqual(splitlinesKeepends("a\r\nb\rc\n"), ["a\r\n", "b\r", "c\n"]);
  assert.deepEqual(splitlinesKeepends("\n\n😀 x\x1dy"), ["\n", "\n", "😀 ", "x\x1d", "y"]);
});

test("passage_plan covers varied documents as the Python core does", () => {
  const run = new Run();
  const plans: Obj[] = [
    doc,
    // The Python test's document: abstract last, a 13,500-character Hangul+emoji block in three spans.
    document([["heading", "초록"], ["paragraph", "초록 주장"], ["heading", "방법"], ["paragraph", "한글🙂".repeat(4500)], ["table_row", "2 | 3"],
      ["heading", "결과"], ["paragraph", "결과 서술"], ["heading", "참고문헌"], ["paragraph", "문헌 항목"]]),
    document([["paragraph", "This sentence references a limitation."], ["paragraph", "본문의 한국어 의미를 정규식으로 판정하지 않는다."]]),
    document([["heading", "서론"], ["heading", "결론"]]),
    document([]),
    // Labels: case, full-width colon, trailing dots, inner space; a paragraph labelled as a heading.
    document([["paragraph", "  ABSTRACT. "], ["paragraph", "a"], ["paragraph", "국문 초록："], ["paragraph", "b"], ["paragraph", "Literature Cited:"],
      ["paragraph", "c"], ["text", "Bibliography"], ["paragraph", "d"], ["heading", "참고 문헌"], ["paragraph", "e"], ["paragraph", "References"],
      ["heading", "Appendix"], ["paragraph", "f"]]),
    // Accumulation: blocks that fill a unit to exactly 6000, then one more character.
    document([["paragraph", "가".repeat(3000)], ["paragraph", "나".repeat(3000)], ["paragraph", "다"], ["paragraph", "라".repeat(5999)],
      ["paragraph", "마".repeat(6000)], ["paragraph", "바".repeat(6001)], ["paragraph", "é".repeat(3001)], ["paragraph", "😀".repeat(12001)]]),
    // Ids such as "10" and "2", and the same segment id twice.
    document([["paragraph", "둘", "2"], ["paragraph", "열", "10"], ["image", "그림", "1"], ["table", "표", "0"], ["paragraph", "둘 다시", "2"]]),
    document([["paragraph", "본문"]], "different"),
  ];
  for (const [i, d] of plans.entries()) run.ok("passage_plan", { document: d }, `plan ${i}`);
  run.ok("passage_plan", { document: plans[1], state: null }, "plan with an explicit null state");
  const state = run.ok("passage_start", { document: plans[1], state: null, job_id: "10", action: "passage_scan" }, "start for plan");
  run.ok("passage_plan", { document: plans[1], state }, "plan of a started state");
  run.fails("passage_plan", { document: { ...plans[1], sha256: "changed" }, state }, "Passage source or contract changed");
  run.fails("passage_plan", { document: document([["paragraph", "더 긴 본문"]]), state }, "Frozen passage coverage differs");
  run.fails("passage_plan", { document: plans[1], state: { ...state, version: "passage-review-0" } }, "Passage source or contract changed");
  run.fails("passage_plan", { document: plans[1], state: { ...state, units: state.units.slice(1) } }, "Frozen passage coverage differs");
  // A stored plan's excluded and warnings are served as stored; units must match.
  run.ok("passage_plan", { document: plans[1], state: { ...state, excluded: [], warnings: ["저장된 경고"] } }, "plan of a stored state's own lists");
  run.fails("passage_plan", { document: plans[1], state: "x" }, null);
  run.fails("passage_plan", { document: { sha256: "x" } }, null);
  run.check();
});

const proposal = (selection: string, over: Obj = {}): Obj => ({
  kind: "scope_shift",
  targetSelectionId: selection,
  title: "대상 범위 변화 😀",
  question: "앞의 제한 조건이 뒤의 전체 주장에도 적용되는가?",
  reason: "같은 대상을 더 넓게 지칭한다.",
  impact: "적용 범위가 달라진다.",
  authorAnswer: "전체 논의에서도 한정된 대상을 의미할 수 있다.",
  evidenceSelectionIds: [selection],
  limits: "외부 사실은 검증하지 않았다.",
  support: "explicit_textual_difference",
  authorAnswerStatus: "does_not_answer",
  ...over,
});
const omit = (o: Obj, ...keys: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));

test("a whole scan, every tool and rejection, threaded through both cores", () => {
  const run = new Run();
  const tool = (state: Obj, attempt_id: unknown, name: unknown, params: unknown, language?: unknown, d: Obj = doc) =>
    ({ document: d, state, attempt_id, name, params, ...(language === undefined ? {} : { language }) });
  // Starting.
  run.fails("passage_start", { document: doc, state: null, job_id: "", action: "passage_scan" }, "Missing or oversized text");
  run.fails("passage_start", { document: doc, state: null, job_id: 5, action: "passage_scan" }, "Missing or oversized text");
  run.fails("passage_start", { document: doc, state: null, job_id: "j".repeat(81), action: "passage_scan" }, "Missing or oversized text");
  run.fails("passage_start", { document: doc, state: null, job_id: "10", action: "adopt" }, "Unknown passage action");
  run.fails("passage_start", { document: doc, state: null, job_id: "10", action: "passage_reconsider", candidate_id: "P1", version: 1, reason: "이유" },
    "Passage candidate version changed");
  let state = run.ok("passage_start", { document: doc, state: null, job_id: "10", action: "passage_scan" }, "start 10");
  run.fails("passage_start", { document: doc, state, job_id: "2", action: "passage_scan" }, "Passage job already exists or running");
  run.fails("passage_start", { document: doc, state, job_id: "10", action: "passage_scan" }, "Passage job already exists or running");
  const units: string[] = state.units.map((u: Obj) => u.id);
  assert.ok(units.length >= 4);

  // Opening the first unit.
  const open = (s: Obj, job_id: unknown, unit_id: unknown, language?: unknown) =>
    ({ document: doc, state: s, job_id, unit_id, ...(language === undefined ? {} : { language }) });
  run.fails("passage_open_unit", open(state, "2", units[0]), "Unknown passage job");
  run.fails("passage_open_unit", open(state, "10", "part-nope"), "Unit not admitted to the running job");
  run.fails("passage_open_unit", open(state, "10", units[0], "fr"), "unsupported review language 'fr'");
  run.fails("passage_open_unit", open(null as any, "10", units[0]), null);
  let opened = run.ok("passage_open_unit", open(state, "10", units[0]), "open unit 0");
  run.fails("passage_open_unit", open(opened.state, "10", units[0]), "This passage read was already attempted; no restart");
  state = opened.state;
  const aid = opened.attemptId;

  // Before the segment is read.
  run.fails("passage_tool", tool(state, "attempt-nope", "read_segment", {}), "Passage attempt is not running");
  for (const name of ["update_diagram", "number_checks", "adopt", "save_reconsideration", ["read_segment"], null]) {
    run.fails("passage_tool", tool(state, aid, name, {}), "Tool outside passage-review scope");
  }
  run.fails("passage_tool", tool(state, aid, "save_candidate", { ...proposal("x"), extra: 1 }), "Unexpected tool fields");
  run.fails("passage_tool", tool(state, aid, "save_candidate", proposal("x")), "Read the assigned segment before saving or finishing");
  run.fails("passage_tool", tool(state, aid, "finish_segment", {}), "Read the assigned segment before saving or finishing");
  run.fails("passage_tool", tool(state, aid, "link_candidate", { candidateId: "P1", role: "answers", note: "n", selectionIds: [] }),
    "Read the assigned segment before saving or finishing");
  run.fails("passage_tool", tool(state, aid, "save_candidate", proposal("x"), "fr"), "unsupported review language 'fr'");
  run.fails("passage_tool", tool(state, aid, "read_segment", { extra: 1 }), "Unexpected tool fields");
  run.fails("passage_tool", tool(state, aid, "read_segment", "x"), "Unexpected tool fields");

  // Navigation and reads (an unsupported language is checked only where text is chosen by it).
  run.ok("passage_tool", tool(state, aid, "document_outline", {}, "fr"), "outline");
  run.fails("passage_tool", tool(state, aid, "document_outline", { query: "x" }), "Unexpected tool fields");
  for (const [query, language] of [["조명", "ko"], ["STRASSE", "en"], ["straße", undefined], ["없는 표현", "ko"], ["😀", "en"], ["ᅡ", "ko"], ["\ud83d", "ko"]]) {
    run.ok("passage_tool", tool(state, aid, "search_source", { query }, language), `search ${query}`);
  }
  run.fails("passage_tool", tool(state, aid, "search_source", { query: "조명" }, "fr"), "unsupported review language 'fr'");
  run.fails("passage_tool", tool(state, aid, "search_source", { query: " " }), "Missing or oversized text");
  run.fails("passage_tool", tool(state, aid, "search_source", { query: "조명", scope: "all" }), "Unexpected tool fields");
  const len = (id: string) => Array.from(doc.segments.find((s: Obj) => s.segment_id === id).text).length;
  const readAt = (s: Obj, blockId: string, after: unknown, language?: unknown) => tool(s, aid, "read_passages", { blockId, after }, language);
  const correct = "Choose a known block and valid source character offset";
  run.fails("passage_tool", readAt(state, "2", len("2")), correct, "read at the end", "CorrectableToolInput");
  run.fails("passage_tool", readAt(state, "2", 10 ** 9), correct, "read far past the end", "CorrectableToolInput");
  run.fails("passage_tool", readAt(state, "2", len("2") + 0.5), correct, "read past the end by half", "CorrectableToolInput");
  run.fails("passage_tool", readAt(state, "s12", 0), correct, "read an empty block", "CorrectableToolInput");
  run.fails("passage_tool", readAt(state, "s99", 0), correct, "read an unknown block", "CorrectableToolInput");
  run.fails("passage_tool", readAt(state, "s99", "x"), correct, "read an unknown block at a string", "CorrectableToolInput");
  run.fails("passage_tool", readAt(state, "", 0), "Missing or oversized text");
  for (const after of ["0", null, [0], { at: 0 }, 1.5]) run.fails("passage_tool", readAt(state, "2", after), null, `read at ${JSON.stringify(after)}`);
  run.fails("passage_tool", tool(state, aid, "read_passages", { blockId: "2" }), "Unexpected tool fields");
  for (const [blockId, after] of [["10", 0], ["2", 3], ["2", -3], ["2", true], ["2", false], ["2", len("2") - 1], ["s9", 1000], ["10", -100000], ["s9", 0], ["s14", 0]] as [string, unknown][]) {
    state = run.ok("passage_tool", readAt(state, blockId, after), `read ${blockId} at ${after}`).state;
  }
  // The same read again adds no selection.
  state = run.ok("passage_tool", readAt(state, "10", 0, "en"), "read 10 again").state;

  // The assigned segment.
  const read = run.ok("passage_tool", tool(state, aid, "read_segment", {}), "read_segment");
  state = read.state;
  assert.equal(read.done, false);
  const selections: Obj[] = read.result.selections;
  assert.ok(selections.length > 2);
  const inUnit = selections.find(s => s.blockId === "2" && s.quote.startsWith("둘째"))!.selectionId;
  const whole = selections[0].selectionId;
  const attemptRead = (s: Obj) => s.attempts.find((a: Obj) => a.id === aid).read;
  const outside = attemptRead(state).find((r: Obj) => r.blockId === "s14").selectionId;
  const negative = attemptRead(state).find((r: Obj) => r.blockId === "2" && r.start === -3).selectionId;
  const save = (params: unknown, language?: unknown, s = state) => tool(s, aid, "save_candidate", params, language);
  // Rejections of a save, on the same state.
  run.fails("passage_tool", save(proposal("forged")), "Select unique IDs actually read in this unit task");
  run.fails("passage_tool", save(proposal(inUnit, { evidenceSelectionIds: [inUnit, inUnit] })), "Select unique IDs actually read in this unit task");
  run.fails("passage_tool", save(proposal(inUnit, { evidenceSelectionIds: [inUnit, "forged"] })), "Select unique IDs actually read in this unit task");
  run.fails("passage_tool", save(proposal(outside)), "A discovery target must be inside the assigned segment");
  run.fails("passage_tool", save(proposal(negative)), "A discovery target must be inside the assigned segment");
  run.fails("passage_tool", save(proposal(inUnit, { evidenceSelectionIds: [] })), "Candidate needs actual read evidence");
  for (const kind of ["method", "statistics", "copyediting", "reference"]) run.fails("passage_tool", save(proposal(inUnit, { kind })), "Unknown tool value");
  run.fails("passage_tool", save(proposal(inUnit, { limits: null })), "Missing or oversized text");
  run.fails("passage_tool", save(proposal(inUnit, { support: null })), "Missing or oversized text");
  run.fails("passage_tool", save(proposal(inUnit, { support: "grounded" })), "Unknown tool value");
  run.fails("passage_tool", save(proposal(inUnit, { authorAnswerStatus: "resolved" })), "Unknown tool value");
  run.fails("passage_tool", save(omit(proposal(inUnit), "authorAnswer")), "Unexpected tool fields");
  run.fails("passage_tool", save(proposal(inUnit, { title: "😀".repeat(4001) })), "Missing or oversized text");
  run.ok("passage_tool", save(proposal(inUnit, { title: "😀".repeat(4000) })), "a title of 4000 code points");
  run.fails("passage_tool", save(proposal(inUnit, { evidenceSelectionIds: Array(13).fill(inUnit) })), "Tool array too large");
  run.fails("passage_tool", save([proposal(inUnit)]), "Unexpected tool fields");
  // The four gates that keep an observation, and limits/support/answer left out.
  for (const [support, authorAnswerStatus] of [["interpretation_only", "does_not_answer"], ["explicit_textual_difference", "uncertain"],
    ["unlicensed_inference", "answers"], ["external_or_data_judgment", "does_not_answer"]]) {
    run.ok("passage_tool", save(proposal(inUnit, { support, authorAnswerStatus })), `observation ${support} ${authorAnswerStatus}`);
  }
  run.ok("passage_tool", save(omit(proposal(inUnit), "support", "authorAnswerStatus")), "support left out");
  run.ok("passage_tool", save(omit(proposal(inUnit), "limits"), "en"), "limits left out, en");
  // Promoted questions, in the model's own key order; then observations.
  const reordered = Object.fromEntries(Object.entries(omit(proposal(inUnit, { evidenceSelectionIds: [inUnit, whole, outside] }), "limits")).reverse());
  let saved = run.ok("passage_tool", save(reordered), "save P1");
  assert.deepEqual(saved.result, { candidateId: "P1", version: 1, reviewerDecision: false });
  state = saved.state;
  saved = run.ok("passage_tool", save(proposal(whole, { kind: "inconsistency", support: "unlicensed_inference" })), "save P2");
  state = saved.state;
  saved = run.ok("passage_tool", save(proposal(inUnit, { support: "interpretation_only" })), "save O1");
  assert.equal(saved.result.observationId, "O1");
  state = saved.state;
  state = run.ok("passage_tool", save(proposal(whole, { authorAnswerStatus: "answers" })), "save O2").state;

  // Links: to a candidate saved in this unit.
  const link = (params: unknown, s = state) => tool(s, aid, "link_candidate", params);
  const linkParams = (selectionIds: string[], over: Obj = {}) => ({ candidateId: "P1", role: "relies-on", note: "같은 구간의 근거", selectionIds, ...over });
  run.fails("passage_tool", link(linkParams([inUnit], { candidateId: "P9" })), "Passage candidate version changed");
  run.fails("passage_tool", link(linkParams([inUnit], { candidateId: "O1" })), "Passage candidate version changed");
  run.fails("passage_tool", link(linkParams(["forged"])), "Select unique IDs actually read in this unit task");
  const linkError = "A link must show what this assigned segment adds; choose only its read selections";
  run.fails("passage_tool", link(linkParams([inUnit, outside])), linkError, "link outside", "CorrectableToolInput");
  run.fails("passage_tool", link(linkParams([negative])), linkError, "link a negative read", "CorrectableToolInput");
  run.fails("passage_tool", link(linkParams([])), linkError, "link nothing", "CorrectableToolInput");
  run.fails("passage_tool", link(linkParams([inUnit], { role: "supports" })), "Unknown tool value");
  state = run.ok("passage_tool", link(Object.fromEntries(Object.entries(linkParams([whole, inUnit])).reverse())), "link P1 reordered").state;

  // Finishing the segment.
  const finished = run.ok("passage_tool", tool(state, aid, "finish_segment", {}, "fr"), "finish_segment");
  assert.equal(finished.done, true);
  state = finished.state;
  run.fails("passage_tool", tool(state, aid, "read_segment", {}), "Passage attempt is not running");

  // The next units see the registry; an English review sees "Body".
  opened = run.ok("passage_open_unit", open(state, "10", units[1], "en"), "open unit 1 en");
  state = opened.state;
  const aid1 = opened.attemptId;
  const read1 = run.ok("passage_tool", tool(state, aid1, "read_segment", {}, "en"), "read_segment 1");
  state = read1.state;
  const sel1 = read1.result.selections[0].selectionId;
  run.fails("passage_tool", tool(state, aid1, "link_candidate", linkParams([inUnit])), "Select unique IDs actually read in this unit task");
  state = run.ok("passage_tool", tool(state, aid1, "link_candidate", linkParams([sel1], { candidateId: "P2", role: "answers" })), "link P2 from unit 1").state;
  state = run.ok("passage_tool", tool(state, aid1, "save_candidate", proposal(sel1), "en"), "save P3 in unit 1").state;
  state = run.ok("passage_tool", tool(state, aid1, "finish_segment", {}), "finish unit 1").state;

  // Finishing the job.
  const finish = (s: Obj, job_id: unknown, status: unknown, error?: unknown) => ({ document: doc, state: s, job_id, status, ...(error === undefined ? {} : { error }) });
  run.fails("passage_finish", finish(state, "2", "complete"), "Unknown passage job");
  run.fails("passage_finish", finish(state, "10", "done"), "Passage job cannot be restarted or rewritten");
  run.fails("passage_finish", finish(state, "10", "complete"), "Unread or interrupted units cannot count as completed");
  opened = run.ok("passage_open_unit", open(state, "10", units[2]), "open unit 2");
  run.fails("passage_finish", finish(opened.state, "10", "complete"), "Unread or interrupted units cannot count as completed");
  state = run.ok("passage_finish", finish(opened.state, "10", "failed", "합성 중단 😀"), "finish failed");
  run.fails("passage_finish", finish(state, "10", "stopped"), "Passage job cannot be restarted or rewritten");
  run.fails("passage_tool", tool(state, opened.attemptId, "read_segment", {}), "Passage attempt is not running");
  run.ok("passage_plan", { document: doc, state }, "plan after a failed job");

  // A second scan takes only the unattempted units.
  state = run.ok("passage_start", { document: doc, state, job_id: "2", action: "passage_scan" }, "start 2");
  run.fails("passage_open_unit", open(state, "2", units[0]), "Unit not admitted to the running job");
  const rest: string[] = last(state.jobs).unitIds;
  for (const unit of rest) {
    opened = run.ok("passage_open_unit", open(state, "2", unit), `open ${unit}`);
    const r = run.ok("passage_tool", tool(opened.state, opened.attemptId, "read_segment", {}), `read ${unit}`);
    state = run.ok("passage_tool", tool(r.state, opened.attemptId, "finish_segment", {}), `finish ${unit}`).state;
  }
  state = run.ok("passage_finish", finish(state, "2", "complete"), "finish 2 complete");
  run.fails("passage_start", { document: doc, state, job_id: "3", action: "passage_scan" }, "No unattempted passage units; no automatic second pass");
  run.ok("passage_plan", { document: doc, state }, "plan with nothing left");
  run.check();
});

/** A finished scan of a small document with P1 and O1, through both cores. */
function scanned(run: Run, d: Obj, drop?: string): { state: Obj; units: string[] } {
  let state = run.ok("passage_start", { document: d, state: null, job_id: "10", action: "passage_scan" }, "start");
  if (drop) state = omit(state, drop);
  const units = state.units.map((u: Obj) => u.id);
  const opened = run.ok("passage_open_unit", { document: d, state, job_id: "10", unit_id: units[0] }, "open");
  const read = run.ok("passage_tool", { document: d, state: opened.state, attempt_id: opened.attemptId, name: "read_segment", params: {} }, "read");
  const sid = read.result.selections[0].selectionId;
  const t = (s: Obj, name: string, params: Obj) => run.ok("passage_tool", { document: d, state: s, attempt_id: opened.attemptId, name, params }, name).state;
  state = t(read.state, "save_candidate", proposal(sid));
  state = t(state, "save_candidate", proposal(sid, { authorAnswerStatus: "uncertain", title: "보류 관찰" }));
  state = t(state, "finish_segment", {});
  for (const unit of units.slice(1)) {
    const o = run.ok("passage_open_unit", { document: d, state, job_id: "10", unit_id: unit }, "open more");
    const r = run.ok("passage_tool", { document: d, state: o.state, attempt_id: o.attemptId, name: "read_segment", params: {} }, "read more");
    state = run.ok("passage_tool", { document: d, state: r.state, attempt_id: o.attemptId, name: "finish_segment", params: {} }, "finish more").state;
  }
  return { state: run.ok("passage_finish", { document: d, state, job_id: "10", status: "complete" }, "finish job"), units };
}

const small = document([["paragraph", "조건과 주장 😀\n한정된 결론 é"], ["heading", "제한"], ["paragraph", "조건을 한정한다 하ᅡ."]], "ef".repeat(32));

test("reviewer actions, promotion and reconsideration, threaded through both cores", () => {
  const run = new Run();
  const d = small;
  let { state } = scanned(run, d);
  const act = (s: Obj, kind: unknown, candidate_id: unknown, version: unknown, text: unknown, more: Obj = {}) =>
    ({ document: d, state: s, kind, candidate_id, version, text, ...more });
  run.fails("passage_user_action", act(state, "decision", "P1", 1, ""), "Missing or oversized text");
  run.fails("passage_user_action", act(state, "decision", "P1", 1, null), "Missing or oversized text");
  run.fails("passage_user_action", act(state, "decision", "P1", 2, "이유", { status: "adopt" }), "Passage candidate version changed");
  run.fails("passage_user_action", act(state, "decision", "2", 1, "이유", { status: "adopt" }), "Passage candidate version changed");
  run.fails("passage_user_action", act(state, "decision", "P1", 1, "이유", { status: "maybe" }), "Unknown reviewer passage action");
  run.fails("passage_user_action", act(state, "decision", "P1", 1, "이유"), "Unknown reviewer passage action");
  run.fails("passage_user_action", act(state, "bogus", "P1", 1, "이유"), "Unknown reviewer passage action");
  run.fails("passage_user_action", act(state, "decision", "O1", 1, "우회 채택", { status: "adopt" }), "Passage candidate version changed");
  run.fails("passage_user_action", { ...act(state, "decision", "P1", 1, "이유", { status: "adopt" }), document: { ...d, sha256: "00" } }, "Passage source or contract changed");
  state = run.ok("passage_user_action", act(state, "decision", "P1", 1, "내 채택 이유 😀", { status: "adopt" }), "adopt P1");
  state = run.ok("passage_user_action", act(state, "decision", "P1", null, "버전 없는 기각", { status: "reject" }), "reject P1 without a version");
  state = run.ok("passage_user_action", act(state, "note", "P1", 1, "내 메모"), "note P1");
  state = run.ok("passage_user_action", act(state, "note", "O1", 1, "보류 상태에 남기는 메모"), "note O1");
  run.fails("passage_user_action", act(state, "note", "O1", 2, "다른 버전"), "Passage candidate version changed");
  // Promotion.
  const promote = (s: Obj, id: unknown, more: Obj = { question: "다른 전제가 이 도출을 보완하는가?", title: "내가 고른 문제" }) => act(s, "promote", id, 1, "내가 판단한 채택 이유", more);
  run.fails("passage_user_action", promote(state, "O9"), "Choose a current deferred observation");
  run.fails("passage_user_action", promote(state, "P1"), "Choose a current deferred observation");
  run.fails("passage_user_action", promote(state, "O1", { title: "제목" }), "Missing or oversized text");
  run.fails("passage_user_action", promote(state, "O1", { question: "질문?", title: " " }), "Missing or oversized text");
  state = run.ok("passage_user_action", promote(state, "O1"), "promote O1");
  assert.equal(last(state.candidates).id, "P2");
  assert.equal(last(Object.keys(last(state.candidates))), "sourceObservationId");
  run.fails("passage_user_action", promote(state, "O1"), "Observation already promoted; use the existing reviewer question");

  // Reconsideration of P1.
  const start = (s: Obj, more: Obj) => ({ document: d, state: s, job_id: "2", action: "passage_reconsider", ...more });
  run.fails("passage_start", start(state, { candidate_id: "P1", version: 1 }), "Missing or oversized text");
  run.fails("passage_start", start(state, { candidate_id: "P1", version: 1, reason: "" }), "Missing or oversized text");
  run.fails("passage_start", start(state, { candidate_id: "P1", version: 2, reason: "이유" }), "Passage candidate version changed");
  run.fails("passage_start", start(state, { candidate_id: "O1", version: 1, reason: "이유" }), "Passage candidate version changed");
  run.fails("passage_start", start(state, { job_id: "10", candidate_id: "P1", version: 1, reason: "이유" }), "Passage job already exists or running");
  state = run.ok("passage_start", start(state, { candidate_id: "P1", version: 1, reason: "저자의 조건 확인 😀" }), "start reconsideration");
  run.fails("passage_start", start(state, { job_id: "3", candidate_id: "P1", version: 1, reason: "이유" }), "Passage job already exists or running");
  const unit = last(state.jobs).unitIds[0];
  run.fails("passage_open_unit", { document: d, state, job_id: "2", unit_id: state.units[1].id }, "Unit not admitted to the running job");
  run.ok("passage_open_unit", { document: d, state, job_id: "2", unit_id: unit }, "open reconsideration ko");
  const opened = run.ok("passage_open_unit", { document: d, state, job_id: "2", unit_id: unit, language: "en" }, "open reconsideration en");
  assert.ok(!("registry" in opened.packet));
  run.fails("passage_open_unit", { document: d, state: opened.state, job_id: "2", unit_id: unit }, "This passage read was already attempted; no restart");
  const aid = opened.attemptId;
  const t = (s: Obj, name: unknown, params: unknown, language?: unknown) =>
    ({ document: d, state: s, attempt_id: aid, name, params, ...(language === undefined ? {} : { language }) });
  state = opened.state;
  const reconsideration = (ids: string[], over: Obj = {}) => ({ result: "withdraw", reason: "한정 조건이 확인된다.", authorAnswer: "조건 있음", evidenceSelectionIds: ids, limits: "이 문제만 재검토했다.", ...over });
  for (const name of ["save_candidate", "link_candidate", "finish_segment"]) run.fails("passage_tool", t(state, name, {}), "Tool outside passage-review scope");
  run.fails("passage_tool", t(state, "save_reconsideration", reconsideration([])), "Read the assigned segment before saving or finishing");
  run.fails("passage_tool", t(state, "save_reconsideration", reconsideration([]), "fr"), "unsupported review language 'fr'");
  const read = run.ok("passage_tool", t(state, "read_segment", {}), "read in reconsideration");
  state = read.state;
  const sid = read.result.selections[1].selectionId;
  state = run.ok("passage_tool", t(state, "read_passages", { blockId: read.result.selections[0].blockId, after: 2 }), "read context").state;
  run.fails("passage_tool", t(state, "save_reconsideration", reconsideration(["forged"])), "Select unique IDs actually read in this unit task");
  run.fails("passage_tool", t(state, "save_reconsideration", reconsideration([sid], { result: "adopt" })), "Unknown tool value");
  run.fails("passage_tool", t(state, "save_reconsideration", reconsideration([sid], { question: "새 질문" })), "Unexpected tool fields");
  run.ok("passage_tool", t(state, "save_reconsideration", reconsideration([])), "reconsider with no evidence");
  run.ok("passage_tool", t(state, "save_reconsideration", omit(reconsideration([sid]), "limits"), "en"), "reconsider without limits, en");
  const reply = run.ok("passage_tool", t(state, "save_reconsideration", Object.fromEntries(Object.entries(reconsideration([sid], { result: "revise" })).reverse())), "reconsider P1");
  assert.equal(reply.done, true);
  assert.deepEqual(reply.result, { candidateId: "P1", version: 2, reviewerDecision: false });
  state = reply.state;
  run.fails("passage_tool", t(state, "read_segment", {}), "Passage attempt is not running");
  state = run.ok("passage_finish", { document: d, state, job_id: "2", status: "complete", error: "" }, "finish reconsideration");
  run.fails("passage_user_action", act(state, "decision", "P1", 1, "오래된 버전", { status: "reject" }), "Passage candidate version changed");
  state = run.ok("passage_user_action", act(state, "decision", "P1", 2, "새 버전 채택", { status: "adopt" }), "adopt P1 v2");

  // The promoted question can be reconsidered too; the next new candidate is P3, not P4.
  state = run.ok("passage_start", start(state, { job_id: "20", candidate_id: "P2", version: 1, reason: "검토 요청" }), "reconsider P2");
  const o2 = run.ok("passage_open_unit", { document: d, state, job_id: "20", unit_id: last(state.jobs).unitIds[0] }, "open P2");
  const r2 = run.ok("passage_tool", { document: d, state: o2.state, attempt_id: o2.attemptId, name: "read_segment", params: {} }, "read P2");
  state = run.ok("passage_tool", { document: d, state: r2.state, attempt_id: o2.attemptId, name: "save_reconsideration",
    params: reconsideration([r2.result.selections[0].selectionId], { result: "maintain" }) }, "maintain P2").state;
  state = run.ok("passage_finish", { document: d, state, job_id: "20", status: "stopped" }, "finish P2 as stopped");
  run.ok("passage_plan", { document: d, state }, "plan after reconsiderations");
  run.check();
});

test("a block longer than a unit: spans from 6000, lines across the boundary, reads past it", () => {
  const run = new Run();
  // 9,000 code points in 3,000 lines (an emoji on each), then a closing line without a break.
  const d = document([["paragraph", "줄😀\n".repeat(3000) + "끝 é"], ["paragraph", "다음 문단 🙂\r\n둘째"]], "12".repeat(32));
  let state = run.ok("passage_start", { document: d, state: null, job_id: "10", action: "passage_scan" }, "start");
  assert.deepEqual(state.units.map((u: Obj) => u.spans.map((s: Obj) => [s.start, s.end])), [[[0, 6000]], [[6000, 9003], [0, 11]]]);
  const second = state.units[1].id;
  const o = run.ok("passage_open_unit", { document: d, state, job_id: "10", unit_id: second, language: "en" }, "open the second span");
  const t = (s: Obj, name: string, params: Obj) => ({ document: d, state: s, attempt_id: o.attemptId, name, params });
  const read = run.ok("passage_tool", t(o.state, "read_segment", {}), "read the second span");
  assert.equal(read.result.selections.length, 257 + 3);
  state = read.state;
  for (const after of [5999, 6000, 3001, 8999, 9002]) state = run.ok("passage_tool", t(state, "read_passages", { blockId: "seg-00001", after }), `read at ${after}`).state;
  const first = read.result.selections[1].selectionId;
  const early = state.attempts[0].read.find((r: Obj) => r.start === 3003 && r.end === 3005)?.selectionId ?? "missing";
  run.fails("passage_tool", t(state, "save_candidate", proposal(early)), "A discovery target must be inside the assigned segment");
  run.fails("passage_tool", t(state, "link_candidate", { candidateId: "P1", role: "answers", note: "n", selectionIds: [first] }), "Passage candidate version changed");
  state = run.ok("passage_tool", t(state, "save_candidate", proposal(first, { evidenceSelectionIds: [first, early] })), "save across the boundary").state;
  run.fails("passage_tool", t(state, "link_candidate", { candidateId: "P1", role: "restates", note: "n", selectionIds: [early] }),
    "A link must show what this assigned segment adds; choose only its read selections", "link before the span", "CorrectableToolInput");
  state = run.ok("passage_tool", t(state, "finish_segment", {}), "finish").state;
  run.ok("passage_plan", { document: d, state }, "plan");
  run.check();
});

test("an older state without observations, and a document edited under the same hash", () => {
  const run = new Run();
  // scanned() drops the observations key right after the start: the first observation adds it at the end.
  const { state } = scanned(run, small, "observations");
  assert.equal(last(Object.keys(state)), "observations");
  const d = small;
  const act = (s: Obj, kind: string, candidate_id: string, version: unknown, text: string, more: Obj = {}) => ({ document: d, state: s, kind, candidate_id, version, text, ...more });
  run.ok("passage_user_action", act(omit(state, "observations"), "note", "P1", 1, "관찰 없는 상태"), "note on a state without observations");
  run.fails("passage_user_action", act(omit(state, "observations"), "promote", "O1", 1, "채택", { question: "질문?", title: "제목" }), "Choose a current deferred observation");
  run.fails("passage_user_action", act({ ...state, observations: null }, "note", "P1", 1, "메모"), null);
  // The same hash and the same lengths: coverage is unchanged and reads quote the document given.
  const edited = { ...small, segments: small.segments.map((s: Obj) => s.segment_id === "seg-00003" ? { ...s, text: "조건을 바꾼다다 하ᅡ." } : s) };
  let s = run.ok("passage_start", { document: edited, state: null, job_id: "1", action: "passage_scan" }, "start edited");
  const o = run.ok("passage_open_unit", { document: small, state: s, job_id: "1", unit_id: s.units[1].id }, "open on the original");
  run.ok("passage_tool", { document: edited, state: o.state, attempt_id: o.attemptId, name: "read_segment", params: {} }, "read the edited text");
  run.fails("passage_tool", { document: { ...small, sha256: "00" }, state: o.state, attempt_id: o.attemptId, name: "read_segment", params: {} }, "Passage source or contract changed");
  s = { ...o.state, jobs: o.state.jobs.map((j: Obj) => ({ ...j, status: "failed" })) };
  run.fails("passage_tool", { document: small, state: s, attempt_id: o.attemptId, name: "read_segment", params: {} }, "Passage job has stopped");
  run.fails("passage_open_unit", { document: small, state: s, job_id: "1", unit_id: s.units[0].id }, "Unit not admitted to the running job");
  run.check();
  assert.ok(compared > 200, `compared ${compared}`);
});

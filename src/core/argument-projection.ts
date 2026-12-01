/**
 * The diagram projection web_review applies to every state it returns: from
 * core/src/crp_core/web_argument.py, argument_examination_project with its helpers and
 * is_reading_prompt, and the projections it calls in web_argument_basis, web_reasoning,
 * web_diagram_logic and web_arrangement (their ledgers' views; the tasks themselves are stage 5).
 */
import { get, need, same, truthy } from "./python-values.ts";
import { contentHash } from "./compat/json.ts";
import { escape, fullmatch, search } from "./compat/regex.ts";
import { cpCompare } from "./compat/text.ts";
import { ARGUMENT_MAP_POLICY, argumentMapCompleteness, argumentMapSnapshot } from "./argument-map.ts";

type Obj = Record<string, any>;

const last = (rows: any[]) => rows[rows.length - 1];

export const VERSION = "web-argument-examination-8";
export const REVIEW_QUESTION = "이 결론은 어떤 논거와 연결 근거로 정당화되는가?";
/** web_reasoning's versions whose staleness follows the source, not the diagram. */
const SOURCE_ONLY = ["source-reasoning-3", "source-reasoning-4", "source-reasoning-5", "source-reasoning-6", "source-reasoning-7",
  "source-reasoning-8", "article-reading-1", "article-reading-2", "source-reasoning-9"];

export const hash = (value: unknown) => contentHash(value);
export const fingerprint = (graph: Obj) => hash({ sourceHash: need(graph, "sourceHash"), ...argumentMapSnapshot(graph) });

/** An open source-review item; no inference verdict determines its disposition. */
export function reviewItem(graph: Obj, runId: unknown, record: Obj): Obj {
  const cid = "argument-" + hash([runId, need(record, "conclusionId")]).slice(0, 20);
  const answer = need(record, "authorAnswer");
  const all = [...need(record, "claims").flatMap((c: Obj) => need(c, "evidence")), ...need(record, "steps").flatMap((s: Obj) => need(s, "evidence")),
    ...need(answer, "evidence"), ...need(record, "contributionEvidence")];
  const unique = new Map<string, unknown>();
  for (const q of all) unique.set(JSON.stringify([need(q, "blockId"), need(q, "quote")]), q);
  const graphEdges = need(graph, "edges");
  const stepEdges = graphEdges.length ? new Set(record.steps.map((s: Obj) => need(s, "edgeId"))) : new Set();
  const edges = graphEdges.filter((e: Obj) => stepEdges.has(need(e, "id")));
  return {
    id: cid,
    version: 1,
    title: truthy(need(record, "question")) ? record.question : REVIEW_QUESTION,
    reason: need(record, "remainingGap"),
    questionBasis: need(record, "questionBasis"),
    questionOrigin: need(record, "questionOrigin"),
    nodeIds: [...new Set([record.conclusionId, ...edges.flatMap((e: Obj) => [...need(e, "from"), need(e, "to")])])],
    edgeIds: edges.map((e: Obj) => e.id),
    evidence: [...unique.values()],
    authorReply: need(answer, "explanation"),
    uncertainty: need(record, "limits"),
    status: "proposed",
    stage: "legacy",
    origin: record.questionOrigin === "model" ? VERSION : "core_review_prompt",
    examinationRunId: runId,
    graphSnapshot: argumentMapSnapshot(graph),
  };
}

export const isReadingPrompt = (concern: Obj) => get(concern, "questionOrigin") === "core_review_prompt";

/** Python's sorted(concerns, key=lambda c: c.get("questionBasis") != "justification"), stable. */
const justificationFirst = (concerns: Obj[]) => [...concerns.filter(c => get(c, "questionBasis") === "justification"),
  ...concerns.filter(c => get(c, "questionBasis") !== "justification")];

/** web_argument_basis.argument_basis_project. */
export function basisProject(graph: Obj): Obj {
  graph = structuredClone(graph);
  const rows = get(graph, "argumentBasisExaminations", []);
  graph.argumentBasis = { status: "not_started", checks: [] };
  if (truthy(rows)) {
    const row = structuredClone(last(rows));
    if (!same(need(row, "graphHash"), fingerprint(graph))) row.status = "stale";
    graph.argumentBasis = row;
  }
  return graph;
}

/** web_reasoning.argument_reasoning_project. */
export function reasoningProject(graph: Obj): Obj {
  graph = structuredClone(graph);
  const rows = get(graph, "argumentReasoningRuns", []);
  graph.argumentReasoning = { status: "not_started", arguments: [], examinations: [] };
  if (truthy(rows)) {
    const row = structuredClone(last(rows));
    const sourceOnly = SOURCE_ONLY.some(v => same(v, need(row, "version")));
    const stale = sourceOnly ? !same(need(row, "sourceHash"), get(graph, "sourceHash")) : !same(need(row, "graphHash"), fingerprint(graph));
    if (stale) row.status = "stale";
    row.semanticValidityVerified = false;
    graph.argumentReasoning = row;
  }
  return graph;
}

/** web_diagram_logic.diagram_logic_project. */
function diagramLogicProject(graph: Obj): Obj {
  graph = structuredClone(graph);
  graph.diagramLogic = { status: "not_started", issueIds: [] };
  if (truthy(get(graph, "diagramLogicRuns"))) {
    const row = structuredClone(last(graph.diagramLogicRuns));
    if (!same(need(row, "graphHash"), fingerprint(graph))) row.status = "stale";
    graph.diagramLogic = row;
  }
  for (const concern of get(graph, "concerns", [])) {
    if (truthy(get(concern, "diagramIssue"))) concern.diagramIssue.stale = !same(need(concern.diagramIssue, "graphHash"), fingerprint(graph));
  }
  return graph;
}

/** web_arrangement._items: what the editorial grouping's fingerprint covers. */
export function arrangementItems(graph: Obj): Obj[] {
  const items: Obj[] = [];
  for (const concern of justificationFirst(get(graph, "concerns", []))) {
    if (get(concern, "questionOrigin") === "core_review_prompt") continue;
    const item: Obj = Object.fromEntries(["id", "version", "title", "reason", "authorReply", "uncertainty", "evidence"]
      .map(k => [k, structuredClone(get(concern, k))]));
    if (Object.hasOwn(concern, "sourceCheck")) item.sourceCheck = structuredClone(concern.sourceCheck);
    if (truthy(get(concern, "diagramIssue"))) {
      item.diagramIssue = structuredClone(concern.diagramIssue);
      item.reason = need(concern.diagramIssue, "explanation");
      const snapshot = need(concern, "graphSnapshot"), nodeIds = need(concern, "nodeIds"), edgeIds = need(concern, "edgeIds");
      const pickKeys = (o: Obj, keys: string[]) => Object.fromEntries(keys.map(k => [k, need(o, k)]));
      item.diagramContext = {
        nodes: need(snapshot, "nodes").filter((n: Obj) => nodeIds.some((i: unknown) => same(i, need(n, "id")))).map((n: Obj) => pickKeys(n,
          snapshot.argumentMapPolicy ? ["id", "kind", "title", "label", "attribution", "conditions", "qualifications"] : ["id", "kind", "label"])),
        edges: need(snapshot, "edges").filter((e: Obj) => edgeIds.some((i: unknown) => same(i, need(e, "id")))).map((e: Obj) => pickKeys(e,
          snapshot.argumentMapPolicy ? ["id", "from", "to", "kind", "explanation", "attribution"] : ["id", "from", "to", "kind", "explanation"])),
        ...(snapshot.argumentMapPolicy ? { argumentMapPolicy: snapshot.argumentMapPolicy,
          arguments: structuredClone((snapshot.arguments ?? []).filter((a: Obj) => a.nodeIds.some((id: string) => nodeIds.includes(id)))) } : {}),
      };
    }
    items.push(item);
  }
  return items;
}

export const arrangementFingerprint = (graph: Obj) => hash([get(graph, "sourceHash"), get(graph, "nodes"), get(graph, "edges"), arrangementItems(graph)]);

/** web_arrangement._format_problems: mechanical reading checks only. */
export function formatProblems(graph: Obj, rewrite: Obj): string[] {
  const text = need(rewrite, "explanation") + "\n" + need(rewrite, "whatToCheck");
  const ids = [...new Set([...get(graph, "nodes", []).map((n: Obj) => need(n, "id")), ...get(graph, "edges", []).map((e: Obj) => need(e, "id"))])];
  const codes = ids.sort(cpCompare).filter(i => fullmatch("[A-Za-z][\\w-]*\\d[\\w-]*", i)
    && search("(?<![A-Za-z0-9_])" + escape(i) + "(?![A-Za-z0-9_])", text));
  const problems: string[] = [];
  if (codes.length) problems.push("diagram_codes");
  if (search("[가-힣][A-Za-z]{2,}", text)) problems.push("mixed_script_word");
  return problems;
}

/** web_arrangement.argument_arrangement_project. */
export function arrangementProject(graph: Obj): Obj {
  graph = structuredClone(graph);
  const rows = get(graph, "argumentArrangements", []);
  graph.argumentArrangement = { status: "not_started", groups: [] };
  if (truthy(rows)) {
    const row = structuredClone(last(rows));
    if (!same(need(row, "fingerprint"), arrangementFingerprint(graph))) row.status = "stale";
    for (const rewrite of get(row, "rewrites", [])) rewrite.formatProblems = formatProblems(graph, rewrite);
    graph.argumentArrangement = row;
  }
  return graph;
}

export function reviewQueue(graph: Obj): Obj {
  graph = diagramLogicProject(reasoningProject(basisProject(graph)));
  const concerns = get(graph, "concerns", []);
  graph.argumentReview = {
    questionIds: justificationFirst(concerns).filter(c => !isReadingPrompt(c)).map(c => need(c, "id")),
    readingIds: concerns.filter((c: Obj) => isReadingPrompt(c)).map((c: Obj) => need(c, "id")),
  };
  return arrangementProject(graph);
}

export function argumentExaminationProject(graph: Obj): Obj {
  graph = structuredClone(graph);
  if (graph.argumentMapPolicy === ARGUMENT_MAP_POLICY) graph.argumentMapReadiness = argumentMapCompleteness(graph);
  else delete graph.argumentMapReadiness;
  const audits = get(graph, "argumentExaminations", []);
  if (!truthy(audits)) {
    graph.argumentExamination = { status: "not_started", checked: 0, total: 0, records: [], semanticValidityVerified: false };
    return reviewQueue(graph);
  }
  const audit = last(audits);
  const status = same(need(audit, "graphHash"), fingerprint(graph)) ? need(audit, "status") : "stale";
  const records = need(audit, "records");
  graph.argumentExamination = {
    ...structuredClone(audit),
    status,
    checked: records.length,
    total: need(audit, "targets").length,
    questionCount: records.filter((r: Obj) => need(r, "question") !== null).length,
    semanticValidityVerified: false,
  };
  for (const record of graph.argumentExamination.records) {
    // Historical ledgers stay intact. Old verdicts have no disposition authority in the view.
    record.reviewQuestion = [get(record, "question"), get(record, "additionalQuestion"), get(record, "reconstructionQuestion")].find(truthy) ?? REVIEW_QUESTION;
    record.questionOrigin = get(record, "questionOrigin", "historical_record");
    record.reviewRequired = true;
    if (!truthy(get(record, "concernId")) && status !== "stale") {
      const item = reviewItem(graph, need(audit, "runId"), {
        ...record, question: null, questionOrigin: "core_review_prompt",
        questionBasis: need(record, "contributionMatch") !== "represented" ? "reconstruction" : "open",
      });
      const concerns = need(graph, "concerns");
      if (!concerns.some((c: Obj) => same(need(c, "id"), item.id))) concerns.push(item);
      record.concernId = item.id;
      record.questionOrigin = "core_review_prompt";
      record.reviewQuestion = REVIEW_QUESTION;
    }
    for (const step of need(record, "steps")) delete step.assessment;
  }
  return reviewQueue(graph);
}

export const methods: Record<string, { params: string[]; run: (kw: Record<string, any>) => unknown }> = {
  argument_examination_project: { params: ["graph"], run: kw => argumentExaminationProject(kw.graph) },
};

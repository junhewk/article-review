/**
 * A saved argument draft, read as a premise-conclusion reconstruction:
 * - screenSummary(): what the agent shows in the conversation. One numbered line per proposition
 *   or named thought experiment or analogy, premises before what they support; a conclusion shows
 *   "∴" and the lines it rests on ("← 1, 2, 4"). Objections and replies are left to the file.
 * - draftMarkdown(): the full file: the same lines with each one's derivation, conditions,
 *   qualifications, the objections and replies aimed at it, other attached material, exact source
 *   passages, limits and scope.
 * Presentation only: nothing here judges or changes the draft.
 */
export type Language = "ko" | "en";
type Obj = Record<string, any>;

const LABELS = {
  ko: {
    title: "논증 재구성 초안", unreviewed: "검토 전", problem: "문제", incomplete: "재구성 미완료",
    full: "전체(도출 설명, 조건, 반론과 응답, 원문 구절, 한계)", partial: (unread: number, total: number) => `원문 읽기 묶음 ${total}개 중 ${unread}개를 읽지 않음`,
    note: "모델이 제안한 읽기입니다. 누락과 오류가 있을 수 있으며, 연구자가 원문과 대조해 판단하고 고칩니다.",
    limits: "한계와 불확실성", argument: "논증", other: "그 밖의 첨부 자료", scope: "범위", source: "원문", conditions: "조건", qualifications: "한정",
    derivedFrom: "도출", model: "모델 재구성", stated: "저자 명시", uncertainAttribution: "출처 불확실", rule: "규칙 적용", implication: "함축",
    dependency: "의존", uncertainLink: "불확실한 연결", applied: "조건 적용", added: "보충", conclusion: "결론", sub: "소결",
    file: "원문 파일", generated: "생성", read: "읽은 범위",
    claimTypes: { evaluative: "가치 평가", normative: "규범", factual: "사실", comparative: "비교", conceptual: "개념", other: "기타" } as Record<string, string>,
    kinds: { example: "예시", analogy: "비유", thought_experiment: "사고 실험", definition: "정의", objection: "반론", reply: "응답", qualification: "한정", context: "맥락" } as Record<string, string>,
  },
  en: {
    title: "Argument reconstruction draft", unreviewed: "unreviewed", problem: "Problem", incomplete: "Reconstruction incomplete",
    full: "Full draft (derivations, conditions, objections and replies, source passages, limits)", partial: (unread: number, total: number) => `${unread} of ${total} source groups not read`,
    note: "A model-proposed reading. Omissions and errors can remain; the researcher judges and edits it against the source.",
    limits: "Limits and uncertainty", argument: "Argument", other: "Other attached material", scope: "Scope", source: "Source", conditions: "Conditions", qualifications: "Qualifications",
    derivedFrom: "From", model: "model reconstruction", stated: "stated by the author", uncertainAttribution: "attribution uncertain", rule: "rule application", implication: "implication",
    dependency: "dependency", uncertainLink: "uncertain link", applied: "Condition", added: "added", conclusion: "conclusion", sub: "intermediate",
    file: "Source file", generated: "Generated", read: "Read",
    claimTypes: { evaluative: "value", normative: "normative", factual: "fact", comparative: "comparison", conceptual: "concept", other: "other" } as Record<string, string>,
    kinds: { example: "Example", analogy: "Analogy", thought_experiment: "Thought experiment", definition: "Definition", objection: "Objection", reply: "Reply", qualification: "Qualification", context: "Context" } as Record<string, string>,
  },
};

/** Kinds shown as their own numbered line (by title). */
const LISTED = new Set(["analogy", "thought_experiment"]);
/** Kinds listed in the file under the step they target. */
const ARGUED = ["objection", "reply"];
const flat = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();

export type Line = { number: number; step?: Obj; material?: Obj };

/** Lines in reading order: every premise before what it supports, named material beside its target. */
export function argumentLines(result: Obj): Line[] {
  const steps: Obj[] = result.steps, connections: Obj[] = result.connections;
  const into = (id: string) => connections.filter(c => c.to === id);
  const placed = new Set<string>(), order: Obj[] = [];
  const ready = (s: Obj) => into(s.id).every(c => (c.inference?.kind !== "implication" || placed.has(result.mainConclusionId))
    && c.from.every((f: string) => placed.has(f) || f === s.id));
  while (order.length < steps.length) {
    // A cycle keeps the draft's own reading order.
    const next = steps.find(s => !placed.has(s.id) && ready(s)) ?? steps.find(s => !placed.has(s.id))!;
    order.push(next); placed.add(next.id);
  }
  const lines: Array<{ step?: Obj; material?: Obj }> = order.map(step => ({ step }));
  for (const material of result.supportingMaterial.filter((m: Obj) => LISTED.has(m.kind))) {
    const at = lines.findIndex(line => line.step && material.targetStepIds.includes(line.step.id));
    if (at < 0) { lines.push({ material }); continue; }
    // After a premise it illustrates; just before a conclusion it bears on.
    const target = lines[at].step!;
    let position = into(target.id).length ? at : at + 1;
    while (!into(target.id).length && position < lines.length && lines[position].material) position++;
    lines.splice(position, 0, { material });
  }
  return lines.map((line, i) => ({ number: i + 1, ...line }));
}

function stepTag(step: Obj, result: Obj, t: (typeof LABELS)["ko"]): string {
  const incoming = result.connections.filter((c: Obj) => c.to === step.id);
  const kind = step.id === result.mainConclusionId ? t.conclusion
    : incoming.length && incoming.every((c: Obj) => c.inference?.kind === "implication") ? t.implication
    : incoming.length ? t.sub : t.claimTypes[step.claimType] ?? step.claimType;
  return `[${kind}${step.attribution === "model_inferred" ? ` · ${t.added}` : ""}]`;
}

function numbers(lines: Line[]) { return new Map(lines.filter(l => l.step).map(l => [l.step!.id, l.number])); }

const refs = (connection: Obj, at: Map<string, number>) =>
  connection.from.map((id: string) => at.get(id)).sort((a: number, b: number) => a - b).join(", ");
function sourcesFrom(connection: Obj, at: Map<string, number>, t: (typeof LABELS)["ko"]) {
  return connection.attribution === "model_reconstructed" ? `${refs(connection, at)} (${t.model})` : refs(connection, at);
}

function oneLine(line: Line, result: Obj, at: Map<string, number>, t: (typeof LABELS)["ko"]): string {
  if (line.material) return `${line.number}. (${t.kinds[line.material.kind] ?? line.material.kind}) ${flat(line.material.title ?? line.material.summary)}`;
  const step = line.step!, incoming = result.connections.filter((c: Obj) => c.to === step.id);
  const from = incoming.length ? ` ← ${incoming.map((c: Obj) => sourcesFrom(c, at, t)).join("; ")}` : "";
  return `${line.number}. ${incoming.length ? "∴ " : ""}${flat(step.statement)} ${stepTag(step, result, t)}${from}`;
}

/** The short reading shown in the conversation. */
export function screenSummary(result: Obj, language: Language, fullDraft: string): string {
  const t = LABELS[language];
  const coverage = result.coverage && result.coverage.complete === false
    ? [t.partial(Number(result.coverage.unreadGroups), Number(result.coverage.requiredGroups))] : [];
  // Blank lines between blocks so the same text reads as plain text and as markdown (a numbered list).
  if (result.status !== "complete")
    return [`${t.incomplete}: ${flat(result.limits)}`, ...coverage, `${t.full}: ${fullDraft}`].join("\n\n");
  const lines = argumentLines(result), at = numbers(lines);
  return [`**${t.title}** (${t.unreviewed})`, `${t.problem}: ${flat(result.problem.statement)}`,
    lines.map(line => oneLine(line, result, at, t)).join("\n"), ...coverage, `${t.full}: ${fullDraft}`].join("\n\n");
}

function passages(record: Obj): string[] {
  const list: Obj[] = record.sourcePassages?.length ? record.sourcePassages : (record.evidence ?? []).map((q: Obj) => ({ spans: [q] }));
  return list.map(passage => {
    const where = passage.spans.map((q: Obj) => q.locator ?? q.blockId).join(" · ");
    return `> ${passage.spans.map((q: Obj) => flat(q.quote)).join(" … ")}${where ? ` (${where})` : ""}`;
  });
}

/** The full draft file. */
export function draftMarkdown(result: Obj, options: { language: Language; sourceName: string; sourceSha256: string; generated: string }): string {
  const t = LABELS[options.language];
  const coverage = result.coverage ? `${t.read}: ${result.coverage.requiredGroups - result.coverage.unreadGroups}/${result.coverage.requiredGroups}` : "";
  const footer = ["", "---", `${t.file}: ${options.sourceName} · sha256 ${options.sourceSha256.slice(0, 16)}… · ${t.generated} ${options.generated}${coverage ? ` · ${coverage}` : ""}`];
  if (result.status !== "complete")
    return [`# ${t.incomplete}: ${options.sourceName}`, "", `## ${t.limits}`, "", flat(result.limits), "", `## ${t.scope}`, "", flat(result.scope), ...footer].join("\n") + "\n";
  const lines = argumentLines(result), at = numbers(lines);
  const indent = (text: string) => `   ${text}`;
  // Each objection or reply sits under the last-numbered step it targets (usually the conclusion).
  const argued = new Map<string, Obj[]>();
  for (const m of result.supportingMaterial.filter((m: Obj) => ARGUED.includes(m.kind))) {
    const home = [...m.targetStepIds].sort((a: string, b: string) => (at.get(b) ?? 0) - (at.get(a) ?? 0))[0];
    argued.set(home, [...(argued.get(home) ?? []), m]);
  }
  const out = [`# ${t.title} (${t.unreviewed}): ${options.sourceName}`, "", t.note, "",
    `**${t.problem}.** ${flat(result.problem.statement)}`, ...passages(result.problem).map(p => p), "",
    `## ${t.limits}`, "", flat(result.limits), "", `## ${t.argument}`, ""];
  for (const line of lines) {
    out.push(oneLine(line, result, at, t));
    if (line.material) {
      const m = line.material;
      out.push(indent(flat(m.summary)));
      out.push(indent(`→ ${m.targetStepIds.map((id: string) => at.get(id)).sort((a: number, b: number) => a - b).join(", ")}`));
      out.push(...passages(m).map(indent));
      continue;
    }
    const step = line.step!;
    for (const c of result.connections.filter((x: Obj) => x.to === step.id)) {
      const how = [c.attribution === "author_stated" ? t.stated : c.attribution === "model_reconstructed" ? t.model : t.uncertainAttribution,
        c.inference?.kind === "rule_application" ? t.rule : c.inference?.kind === "implication" ? t.implication : null,
        c.kind === "dependency" ? t.dependency : c.kind === "uncertain" ? t.uncertainLink : null].filter(Boolean).join(" · ");
      out.push(indent(`${t.derivedFrom} ${refs(c, at)} (${how}): ${flat(c.explanation)}`));
      const rule = c.inference?.ruleId ? result.steps.find((s: Obj) => s.id === c.inference.ruleId) : null;
      for (const b of c.inference?.bindings ?? [])
        out.push(indent(`- ${t.applied}: ${flat(rule?.conditions?.[b.conditionIndex])} ← ${b.groundIds.map((id: string) => at.get(id)).join(", ")}`));
      out.push(...passages(c).map(indent));
    }
    for (const condition of step.conditions ?? []) out.push(indent(`- ${t.conditions}: ${flat(condition)}`));
    for (const q of step.qualifications ?? []) out.push(indent(`- ${t.qualifications}: ${flat(q)}`));
    out.push(...passages(step).map(indent));
    for (const kind of ARGUED) for (const m of (argued.get(step.id) ?? []).filter(m => m.kind === kind)) {
      const also = m.targetStepIds.length > 1 ? ` (→ ${m.targetStepIds.map((id: string) => at.get(id)).sort((a: number, b: number) => a - b).join(", ")})` : "";
      out.push(indent(`- ${t.kinds[m.kind]}: ${flat(m.title ?? "")}${also}`), indent(`  ${flat(m.summary)}`));
      out.push(...passages(m).map(text => indent(`  ${text}`)));
    }
  }
  const rest = result.supportingMaterial.filter((m: Obj) => !LISTED.has(m.kind) && !ARGUED.includes(m.kind));
  if (rest.length) {
    out.push("", `## ${t.other}`, "");
    for (const m of rest) {
      out.push(`- (${t.kinds[m.kind] ?? m.kind}) ${flat(m.title ?? "")} → ${m.targetStepIds.map((id: string) => at.get(id)).join(", ")}: ${flat(m.summary)}`);
      out.push(...passages(m).map(indent));
    }
  }
  out.push("", `## ${t.scope}`, "", flat(result.scope), ...footer);
  return out.join("\n") + "\n";
}

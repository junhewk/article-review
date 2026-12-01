/**
 * Readable views of a saved argument draft for the plugin: one self-contained HTML reader with a
 * drawn diagram, and a Mermaid flowchart. Presentation only: no record is rewritten, scored or
 * judged, and the page loads nothing from the network.
 */
type Obj = Record<string, any>;
export type Language = "ko" | "en";

const LABELS = {
  ko: {
    title: "논증 재구성 초안", note: "모델이 제안한 읽기입니다. 누락과 오류가 있을 수 있으며, 연구자가 원문과 함께 판단하고 수정합니다.",
    status: "모델 초안 · 검토 전", problem: "해결하려는 문제", limits: "한계와 불확실성", scope: "범위", diagram: "논증도",
    diagramNote: "배치는 연결을 읽기 쉽게 보여 줄 뿐, 타당성 판단이 아닙니다. 상자를 누르면 해당 단계로 이동합니다.",
    steps: "논증 단계", source: "원문 구절", conditions: "성립 조건", qualifications: "한정", added: "재구성에서 보충한 주장",
    connection: "제안된 연결", related: "연결된 단계", alsoFor: "다른 단계에도 연결됨", applied: "적용 조건",
    incomplete: "재구성 미완료", coverage: "읽기 범위", generated: "생성", file: "원문 파일",
    partial: (unread: number, total: number) => `원문을 일부만 읽고 만든 초안입니다: 읽기 묶음 ${total}개 중 ${unread}개를 읽지 않았습니다.`,
    roles: { premise: "전제", intermediate_conclusion: "중간 결론", main_conclusion: "중심 결론" } as Record<string, string>,
    claimTypes: { evaluative: "가치 평가", normative: "규범적 주장", factual: "사실 주장", comparative: "비교", conceptual: "개념적 주장", other: "기타" } as Record<string, string>,
    materialTypes: { example: "예시", analogy: "비유", thought_experiment: "사고 실험", definition: "정의", objection: "반론", reply: "응답", qualification: "한정", context: "맥락" } as Record<string, string>,
    kinds: { support: "지지", dependency: "의존", uncertain: "불확실" } as Record<string, string>,
    inferences: { reasoning: "추론", rule_application: "규칙 적용", implication: "함축" } as Record<string, string>,
    edgeAttribution: { author_stated: "저자가 명시", model_reconstructed: "모델이 재구성", uncertain: "출처 불확실" } as Record<string, string>,
    footer: "이 파일은 제출된 초안을 보여 줄 뿐이며, 논증이 옳거나 완전하다는 뜻이 아닙니다.",
  },
  en: {
    title: "Argument reconstruction draft", note: "A model-proposed reading. Omissions and errors can remain; the researcher judges and edits it alongside the source.",
    status: "Model draft · unreviewed", problem: "Problem addressed", limits: "Limits and uncertainty", scope: "Scope", diagram: "Diagram",
    diagramNote: "The layout only makes connections easier to follow; it is not a validity judgment. Select a box to jump to its step.",
    steps: "Reasoning steps", source: "Source passages", conditions: "Conditions", qualifications: "Qualifications", added: "Statement added in reconstruction",
    connection: "Proposed connection", related: "Linked steps", alsoFor: "Also linked to another step", applied: "Applied condition",
    incomplete: "Reconstruction incomplete", coverage: "Reading coverage", generated: "Generated", file: "Source file",
    partial: (unread: number, total: number) => `Drafted from partial reading: ${unread} of ${total} source groups were not read.`,
    roles: { premise: "Premise", intermediate_conclusion: "Intermediate conclusion", main_conclusion: "Central conclusion" } as Record<string, string>,
    claimTypes: { evaluative: "Value judgment", normative: "Normative claim", factual: "Factual claim", comparative: "Comparison", conceptual: "Conceptual claim", other: "Other" } as Record<string, string>,
    materialTypes: { example: "Example", analogy: "Analogy", thought_experiment: "Thought experiment", definition: "Definition", objection: "Objection", reply: "Reply", qualification: "Qualification", context: "Context" } as Record<string, string>,
    kinds: { support: "Support", dependency: "Dependency", uncertain: "Uncertain" } as Record<string, string>,
    inferences: { reasoning: "Reasoning", rule_application: "Rule application", implication: "Implication" } as Record<string, string>,
    edgeAttribution: { author_stated: "Stated by the author", model_reconstructed: "Reconstructed by the model", uncertain: "Attribution uncertain" } as Record<string, string>,
    footer: "This file shows a submitted draft; it does not mean the argument is correct or complete.",
  },
};

const escape = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const anchor = (prefix: string, id: string) => `${prefix}-${String(id).replace(/[^A-Za-z0-9_-]/g, c => `_${c.codePointAt(0)!.toString(16)}`)}`;
const wide = (c: string) => /[ᄀ-ᇿ⺀-꓏가-힯豈-﫿︰-﹏＀-￯]/u.test(c);

/** Wrap by display width (CJK counts double), ending with an ellipsis when lines run out. */
export function wrapText(text: string, units: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = "", width = 0;
  const measure = (value: string) => [...value].reduce((n, c) => n + (wide(c) ? 2 : 1), 0);
  const push = () => { lines.push(line); line = ""; width = 0; };
  for (const word of text.replace(/\s+/g, " ").trim().split(" ")) {
    const size = measure(word);
    if (line && width + 1 + size > units) push();
    if (size <= units) { width += (line ? 1 : 0) + size; line += (line ? " " : "") + word; continue; }
    for (const c of word) {
      const w = wide(c) ? 2 : 1;
      if (width + w > units) push();
      line += c; width += w;
    }
  }
  if (line) push();
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = [...kept[maxLines - 1]];
  while (last.length && measure(last.join("") + "…") > units) last = last.slice(0, -1);
  kept[maxLines - 1] = last.join("").trimEnd() + "…";
  return kept;
}

/**
 * Rows by longest path to the end of the reasoning, so each step sits as close as possible above
 * the claim it supports (a premise used only by the main claim is not drawn across intermediate
 * steps). A cycle shares one row and stays visible.
 */
export function diagramRanks(steps: Obj[], connections: Obj[]): Map<string, number> {
  const ids = steps.map(s => s.id as string), known = new Set(ids);
  const next = new Map(ids.map(id => [id, [] as string[]]));
  for (const c of connections) for (const from of c.from) if (known.has(from) && known.has(c.to)) next.get(from)!.push(c.to);
  let counter = 0;
  const index = new Map<string, number>(), low = new Map<string, number>(), stack: string[] = [], on = new Set<string>();
  const component = new Map<string, number>(), components: string[][] = [];
  const visit = (v: string) => {
    index.set(v, counter); low.set(v, counter++); stack.push(v); on.add(v);
    for (const w of next.get(v)!) {
      if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)); }
      else if (on.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    }
    if (low.get(v) === index.get(v)) {
      const group: string[] = [];
      let w: string;
      do { w = stack.pop()!; on.delete(w); group.push(w); component.set(w, components.length); } while (w !== v);
      components.push(group);
    }
  };
  for (const id of ids) if (!index.has(id)) visit(id);
  // Tarjan emits a component after every component it reaches, so successors are already measured.
  const height = new Array(components.length).fill(0);
  components.forEach((group, i) => {
    for (const id of group) for (const to of next.get(id)!) {
      const j = component.get(to)!;
      if (j !== i) height[i] = Math.max(height[i], height[j] + 1);
    }
  });
  const top = Math.max(0, ...height);
  return new Map(ids.map(id => [id, top - height[component.get(id)!]]));
}

const NODE_WIDTH = 260, GAP_X = 36, GAP_Y = 76, LINE = 18, PAD = 14, MAX_LINES = 5, UNITS = 34, MAX_PER_ROW = 4;

/** An inline SVG of the main steps and their joint connections, linked to the reader below it. */
export function diagramSvg(result: Obj, language: Language): string {
  const t = LABELS[language], steps: Obj[] = result.steps, connections: Obj[] = result.connections;
  const numbers = new Map(steps.map((s, i) => [s.id, i + 1]));
  const ranks = diagramRanks(steps, connections), order = new Map(steps.map((s, i) => [s.id, i]));
  const targets = new Map(steps.map(s => [s.id, connections.filter(c => c.from.includes(s.id)).map(c => c.to as string)]));
  // Lay rows out from the bottom so each row can sit above the claims it supports; x is centred on 0 until the end.
  const centre = new Map<string, number>(), rows: Obj[][] = [];
  for (const rank of [...new Set(ranks.values())].sort((a, b) => b - a)) {
    const pull = (s: Obj) => { const xs = targets.get(s.id)!.flatMap(id => centre.has(id) ? [centre.get(id)!] : []);
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : Infinity; };
    const members = steps.filter(s => ranks.get(s.id) === rank).sort((a, b) => pull(a) - pull(b) || order.get(a.id)! - order.get(b.id)!);
    const chunks: Obj[][] = [];
    for (let i = 0; i < members.length; i += MAX_PER_ROW) chunks.push(members.slice(i, i + MAX_PER_ROW));
    for (const row of chunks.reverse()) {
      const span = row.length * NODE_WIDTH + (row.length - 1) * GAP_X, pulls = row.map(pull).filter(Number.isFinite);
      // A whole row moves toward the claims it supports; rows never share a level, so nothing overlaps.
      const shift = pulls.length ? pulls.reduce((a, b) => a + b, 0) / pulls.length : 0;
      row.forEach((s, i) => centre.set(s.id, shift - span / 2 + NODE_WIDTH / 2 + i * (NODE_WIDTH + GAP_X)));
      rows.unshift(row);
    }
  }
  const left = Math.min(...steps.map(s => centre.get(s.id)!)) - NODE_WIDTH / 2 - GAP_X;
  const width = Math.max(...steps.map(s => centre.get(s.id)!)) + NODE_WIDTH / 2 + GAP_X - left;
  const box = new Map<string, { x: number; y: number; w: number; h: number; lines: string[] }>();
  let y = 24;
  for (const row of rows) {
    const laid = row.map(step => ({ step, lines: wrapText(step.statement, UNITS, MAX_LINES) }));
    const rowHeight = Math.max(...laid.map(({ lines }) => PAD * 2 + LINE + lines.length * LINE));
    for (const { step, lines } of laid) box.set(step.id, { x: centre.get(step.id)! - NODE_WIDTH / 2 - left, y, w: NODE_WIDTH, h: rowHeight, lines });
    y += rowHeight + GAP_Y;
  }
  const height = y - GAP_Y + 24;
  const paths: string[] = [];
  const curve = (x1: number, y1: number, x2: number, y2: number) => {
    const bend = Math.max(28, Math.abs(y2 - y1) / 2);
    return `M${x1.toFixed(1)} ${y1.toFixed(1)} C${x1.toFixed(1)} ${(y1 + bend).toFixed(1)} ${x2.toFixed(1)} ${(y2 - bend).toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  };
  for (const target of steps) {
    const incoming = connections.filter(c => c.to === target.id), to = box.get(target.id)!;
    incoming.forEach((c, i) => {
      const style = `edge kind-${escape(c.kind)} inference-${escape(c.inference?.kind ?? "reasoning")}`;
      const endX = to.x + to.w / 2 + (i - (incoming.length - 1) / 2) * Math.min(48, to.w / Math.max(1, incoming.length));
      const title = `<title>${escape(`${c.from.map((id: string) => numbers.get(id)).join(" + ")} → ${numbers.get(c.to)} · ${t.kinds[c.kind] ?? c.kind} · ${t.inferences[c.inference?.kind] ?? c.inference?.kind}\n${c.explanation}`)}</title>`;
      const starts = c.from.map((id: string) => box.get(id)).filter(Boolean) as Array<{ x: number; y: number; w: number; h: number }>;
      if (starts.length === 1) {
        const s = starts[0];
        paths.push(`<g class="${style}">${title}<path d="${curve(s.x + s.w / 2, s.y + s.h, endX, to.y)}" marker-end="url(#arrow)"/></g>`);
        return;
      }
      const joinY = to.y - 26, joinX = endX;
      paths.push(`<g class="${style}">${title}${starts.map(s => `<path d="${curve(s.x + s.w / 2, s.y + s.h, joinX, joinY)}"/>`).join("")}`
        + `<path d="M${joinX.toFixed(1)} ${joinY.toFixed(1)} L${endX.toFixed(1)} ${to.y.toFixed(1)}" marker-end="url(#arrow)"/>`
        + `<circle class="join" cx="${joinX.toFixed(1)}" cy="${joinY.toFixed(1)}" r="5"/></g>`);
    });
  }
  const nodes = steps.map(step => {
    const b = box.get(step.id)!, roleClass = `role-${escape(step.role)}${step.attribution === "model_inferred" ? " inferred" : ""}`;
    const text = b.lines.map((line, i) => `<tspan x="${(b.x + PAD).toFixed(1)}" y="${(b.y + PAD + LINE * (i + 2) - 4).toFixed(1)}">${escape(line)}</tspan>`).join("");
    return `<a href="#${anchor("step", step.id)}" class="node ${roleClass}"><title>${escape(step.statement)}</title>`
      + `<rect x="${b.x.toFixed(1)}" y="${b.y.toFixed(1)}" width="${b.w}" height="${b.h}" rx="8"/>`
      + `<text class="node-head" x="${(b.x + PAD).toFixed(1)}" y="${(b.y + PAD + LINE - 4).toFixed(1)}">${numbers.get(step.id)} · ${escape(t.roles[step.role] ?? step.role)}</text>`
      + `<text class="node-text">${text}</text></a>`;
  });
  // Shrinks to the page down to a readable size, then scrolls sideways inside its frame.
  const size = `width:100%;max-width:${width.toFixed(0)}px;min-width:${Math.min(width, 720).toFixed(0)}px`;
  return `<svg class="diagram" viewBox="0 0 ${width.toFixed(0)} ${height.toFixed(0)}" style="${size}" role="img" aria-label="${escape(t.diagram)}">`
    + `<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z"/></marker></defs>`
    + paths.join("") + nodes.join("") + `</svg>`;
}

function sources(record: Obj, t: typeof LABELS.ko) {
  const passages: Obj[] = record.sourcePassages?.length ? record.sourcePassages
    : (record.evidence ?? []).map((q: Obj) => ({ spans: [q], quote: q.quote }));
  if (!passages.length) return "";
  return `<details class="sources"><summary>${t.source} <span>${passages.length}</span></summary>${passages.map(passage =>
    `<section><small>${escape(passage.spans.map((q: Obj) => q.locator ?? q.blockId).join(" · "))}</small>`
    + `<blockquote>${passage.spans.map((q: Obj) => `<p>${escape(q.quote)}</p>`).join("")}</blockquote></section>`).join("")}</details>`;
}

const STYLE = `
:root { color-scheme: light dark; --bg: #fbfaf7; --fg: #1d1d1b; --muted: #6a6862; --line: #dedbd3; --soft: #f1efe9;
  --accent: #2f5d8a; --accent-soft: #e6eef6; --flag: #9a5b00; --flag-soft: #fbf1dc; --node: #ffffff; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --bg: #161615; --fg: #ecebe6; --muted: #a29f97;
  --line: #3a3935; --soft: #22211f; --accent: #8db4dc; --accent-soft: #1f2c39; --flag: #e3ad55; --flag-soft: #2d2416; --node: #1d1c1a; } }
:root[data-theme="dark"] { --bg: #161615; --fg: #ecebe6; --muted: #a29f97; --line: #3a3935; --soft: #22211f;
  --accent: #8db4dc; --accent-soft: #1f2c39; --flag: #e3ad55; --flag-soft: #2d2416; --node: #1d1c1a; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.7 -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", "Segoe UI", sans-serif; }
main { max-width: 1040px; margin: 0 auto; padding: 28px 16px 64px; }
header h1 { font-size: 24px; margin: 0 0 6px; }
.status { display: inline-block; padding: 2px 10px; border-radius: 99px; background: var(--soft); color: var(--muted); font-size: 12px; }
.note, small, .meta { color: var(--muted); }
h2 { font-size: 13px; letter-spacing: .02em; color: var(--muted); margin: 32px 0 10px; }
.problem { font-size: 18px; white-space: pre-wrap; }
.limits { margin: 18px 0; padding: 16px 20px; border: 1px solid var(--flag); border-left-width: 4px; border-radius: 8px; background: var(--flag-soft); }
.limits h2 { margin: 0 0 6px; color: var(--flag); font-size: 16px; }
.limits p { margin: 0; white-space: pre-wrap; }
.diagram-wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: 8px; background: var(--soft); padding: 8px; }
svg.diagram { display: block; margin: 0 auto; max-width: none; font-size: 13px; }
svg .node rect { fill: var(--node); stroke: var(--line); stroke-width: 1.2; }
svg .node.role-main_conclusion rect { stroke: var(--accent); stroke-width: 2.6; }
svg .node.role-intermediate_conclusion rect { stroke: var(--accent); }
svg .node.inferred rect { stroke-dasharray: 5 4; }
svg .node:hover rect, svg .node:focus rect { fill: var(--accent-soft); }
svg .node-head { fill: var(--muted); font-size: 11px; }
svg .node-text { fill: var(--fg); }
svg .edge path { fill: none; stroke: var(--muted); stroke-width: 1.5; }
svg .edge.kind-uncertain path { stroke-dasharray: 6 5; }
svg .edge.inference-implication path { stroke-dasharray: 2 4; }
svg .edge.inference-rule_application path { stroke: var(--accent); }
svg .join { fill: var(--muted); }
svg marker path { fill: var(--muted); }
ol.steps { list-style: none; padding: 0; margin: 0; }
ol.steps > li { padding: 22px 0; border-top: 1px solid var(--line); scroll-margin-top: 16px; }
ol.steps > li.main { border-left: 4px solid var(--accent); padding-left: 16px; }
ol.steps > li:target { background: var(--accent-soft); }
.step-head { display: flex; gap: 10px; align-items: center; font-size: 12px; color: var(--muted); }
.num { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border: 1px solid var(--line); border-radius: 50%; color: var(--fg); font-size: 14px; }
.statement { font-size: 17px; margin: 10px 0 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
.qualifier { display: flex; gap: 12px; font-size: 13px; color: var(--muted); }
.qualifier strong { min-width: 64px; }
.qualifier ul { margin: 0; padding-left: 18px; }
.connection { margin: 14px 0; padding: 12px 16px; background: var(--soft); border-radius: 8px; font-size: 14px; }
.connection-head { font-size: 12px; color: var(--muted); }
.connection p { margin: 6px 0 0; white-space: pre-wrap; }
a.ref { color: var(--accent); font-variant-numeric: tabular-nums; padding: 0 3px; }
.sources { margin: 10px 0; font-size: 13px; }
.sources summary { cursor: pointer; color: var(--muted); }
.sources section { margin-top: 10px; padding: 8px 14px; border-left: 2px solid var(--line); }
.sources blockquote { margin: 6px 0; font-family: Georgia, "Noto Serif KR", serif; white-space: pre-wrap; overflow-wrap: anywhere; }
.material { margin: 10px 0; padding: 10px 14px; border: 1px solid var(--line); border-radius: 8px; font-size: 14px; }
.material summary { cursor: pointer; }
.material summary span { color: var(--muted); font-size: 11px; margin-right: 10px; }
.material p { white-space: pre-wrap; }
.scope p { white-space: pre-wrap; }
footer { margin-top: 40px; font-size: 12px; color: var(--muted); border-top: 1px solid var(--line); padding-top: 12px; }
@media (max-width: 640px) { .qualifier { display: block; } .statement, .problem { font-size: 16px; } }
`;

/** One self-contained page: problem, limits, diagram, numbered steps with sources, scope. */
export function draftHtml(result: Obj, options: { language: Language; sourceName: string; sourceSha256: string; generated: string }): string {
  const t = LABELS[options.language];
  const head = (title: string) => `<!doctype html><html lang="${options.language}"><head><meta charset="utf-8">`
    + `<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title><style>${STYLE}</style></head><body><main>`;
  const footer = `<footer>${t.file}: ${escape(options.sourceName)} · sha256 ${escape(options.sourceSha256.slice(0, 16))}… · ${t.generated} ${escape(options.generated)}<br>${t.footer}</footer></main></body></html>\n`;
  if (result.status !== "complete") {
    const coverage = result.coverage ? `<h2>${t.coverage}</h2><p class="meta">${escape(JSON.stringify(result.coverage))}</p>` : "";
    return head(`${t.incomplete} · ${options.sourceName}`) + `<header><h1>${t.incomplete}</h1></header>`
      + `<section class="limits"><h2>${t.limits}</h2><p>${escape(result.limits)}</p></section>`
      + `<section class="scope"><h2>${t.scope}</h2><p>${escape(result.scope)}</p></section>${coverage}` + footer;
  }
  const steps: Obj[] = result.steps, connections: Obj[] = result.connections, materials: Obj[] = result.supportingMaterial;
  const numbers = new Map(steps.map((s, i) => [s.id, i + 1]));
  const ref = (id: string) => `<a class="ref" href="#${anchor("step", id)}">${numbers.get(id) ?? "?"}</a>`;
  const owner = (m: Obj) => steps.find(s => m.targetStepIds.includes(s.id))?.id;
  const material = (m: Obj) => {
    const heading = String(m.summary).split(/[:：]/)[0];
    return `<details class="material" id="${anchor("material", m.id)}"><summary><span>${escape(t.materialTypes[m.kind] ?? m.kind)}</span>`
      + `${escape(heading.length < 110 ? heading : t.materialTypes[m.kind] ?? m.kind)}</summary><p>${escape(m.summary)}</p>`
      + `<div class="meta">${t.related} ${m.targetStepIds.map(ref).join(" ")}</div>${sources(m, t)}</details>`;
  };
  const stepItems = steps.map((step, index) => {
    const qualifiers = ([[t.conditions, step.conditions], [t.qualifications, step.qualifications]] as const)
      .filter(([, values]) => values?.length)
      .map(([label, values]) => `<div class="qualifier"><strong>${label}</strong><ul>${values.map((v: string) => `<li>${escape(v)}</li>`).join("")}</ul></div>`).join("");
    const incoming = connections.filter(c => c.to === step.id).map(c => {
      const rule = c.inference?.kind === "rule_application" ? steps.find(s => s.id === c.inference.ruleId) : undefined;
      const bindings = rule ? c.inference.bindings.map((b: Obj) => `<div class="meta">${t.applied}: ${escape(rule.conditions[b.conditionIndex])} ← ${b.groundIds.map(ref).join(" + ")}</div>`).join("") : "";
      return `<section class="connection"><div class="connection-head">${t.connection} · ${c.from.map(ref).join(" + ")} → ${ref(c.to)} · `
        + `${escape(t.kinds[c.kind] ?? c.kind)} · ${escape(t.inferences[c.inference?.kind] ?? c.inference?.kind ?? "")} · ${escape(t.edgeAttribution[c.attribution] ?? c.attribution)}</div>`
        + `<p>${escape(c.explanation)}</p>${bindings}${sources(c, t)}</section>`;
    }).join("");
    const attached = materials.filter(m => owner(m) === step.id).map(material).join("");
    const elsewhere = materials.filter(m => m.targetStepIds.includes(step.id) && owner(m) !== step.id)
      .map(m => `<div class="meta"><a class="ref" href="#${anchor("material", m.id)}">${t.alsoFor} · ${escape(t.materialTypes[m.kind] ?? m.kind)}</a></div>`).join("");
    return `<li id="${anchor("step", step.id)}" class="${step.role === "main_conclusion" ? "main" : ""}">`
      + `<div class="step-head"><span class="num">${index + 1}</span><span>${escape(t.roles[step.role] ?? step.role)} · ${escape(t.claimTypes[step.claimType] ?? step.claimType)}</span></div>`
      + `<p class="statement">${escape(step.statement)}</p>${step.attribution === "model_inferred" ? `<p class="meta">${t.added}</p>` : ""}`
      + qualifiers + incoming + sources(step, t) + attached + elsewhere + `</li>`;
  }).join("");
  const unattached = materials.filter(m => !owner(m));
  const coverage = result.coverage;
  const partial = coverage && coverage.complete === false
    ? `<p><strong>${escape(t.partial(Number(coverage.unreadGroups), Number(coverage.requiredGroups)))}</strong></p>` : "";
  return head(`${t.title} · ${options.sourceName}`)
    + `<header><h1>${t.title}</h1><span class="status">${t.status}</span><p class="note">${t.note}</p></header>`
    + `<h2>${t.problem}</h2><p class="problem">${escape(result.problem.statement)}</p>${sources(result.problem, t)}`
    + `<section class="limits"><h2>${t.limits}</h2>${partial}<p>${escape(result.limits)}</p></section>`
    + `<h2>${t.diagram}</h2><p class="note">${t.diagramNote}</p><div class="diagram-wrap">${diagramSvg(result, options.language)}</div>`
    + `<h2>${t.steps}</h2><ol class="steps">${stepItems}</ol>`
    + (unattached.length ? `<section>${unattached.map(material).join("")}</section>` : "")
    + `<section class="scope"><h2>${t.scope}</h2><p>${escape(result.scope)}</p></section>` + footer;
}

/** A Mermaid flowchart of the main steps; joint premises meet at one junction before their target. */
export function draftMermaid(result: Obj, language: Language): string {
  if (result.status !== "complete") return `%% ${LABELS[language].incomplete}\n`;
  const t = LABELS[language], steps: Obj[] = result.steps;
  const node = new Map(steps.map((s, i) => [s.id, `S${i + 1}`]));
  const label = (value: string) => value.replace(/"/g, "#quot;").replace(/[<>]/g, c => c === "<" ? "#lt;" : "#gt;").replace(/\s+/g, " ");
  const short = (value: string) => [...value].length > 90 ? [...value].slice(0, 89).join("") + "…" : value;
  const lines = ["flowchart TD"];
  steps.forEach((s, i) => lines.push(`  ${node.get(s.id)}["${i + 1}. ${label(t.roles[s.role] ?? s.role)}<br/>${label(short(s.statement))}"]`));
  result.connections.forEach((c: Obj, i: number) => {
    const arrow = c.inference?.kind === "implication" || c.kind === "uncertain" ? "-.->" : "-->";
    const tag = `|${label(t.inferences[c.inference?.kind] ?? c.inference?.kind ?? "")}|`;
    if (c.from.length === 1) { lines.push(`  ${node.get(c.from[0])} ${arrow}${tag} ${node.get(c.to)}`); return; }
    const join = `J${i + 1}`;
    lines.push(`  ${join}(( ))`);
    for (const from of c.from) lines.push(`  ${node.get(from)} --- ${join}`);
    lines.push(`  ${join} ${arrow}${tag} ${node.get(c.to)}`);
  });
  lines.push("  classDef main stroke-width:3px;", "  classDef inferred stroke-dasharray: 5 4;");
  const main = steps.filter(s => s.role === "main_conclusion").map(s => node.get(s.id));
  const inferred = steps.filter(s => s.attribution === "model_inferred").map(s => node.get(s.id));
  if (main.length) lines.push(`  class ${main.join(",")} main;`);
  if (inferred.length) lines.push(`  class ${inferred.join(",")} inferred;`);
  return lines.join("\n") + "\n";
}

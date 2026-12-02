/**
 * Section review (prose) and methodology review on a work folder: the passage kernel
 * (src/core/passage-review.ts) unit by unit. Units may be opened in any order and again; each open is
 * an attempt with its own contract (system text, tools, packaged skill) and task-local selectors.
 * The agent calls the attempt's tools through review_step. Every saved finding is a candidate with
 * its labels; report.md is rewritten after every change, and review_units and review_finish return a
 * one-line-per-candidate summary for the conversation. No model is called here.
 */
import fs from "node:fs";
import path from "node:path";
import { passageFinish, passageOpenUnit, passagePlan, passageStart, passageTool } from "../core/passage-review.ts";
import { METHODOLOGY_PROFILES } from "../core/methodology-profiles.ts";
import { latestCandidates, report, summary } from "./passage-summary.ts";
import { SHOW } from "./present.ts";
import { DIR, LANGUAGE, ToolError, message, readJson, schemaProblem, writeJson, writePrivate, type Module, type Obj, type Tool } from "./common.ts";
import type { Workspace } from "./workspace.ts";
import { withStructure } from "./structure-summary.ts";

type Kind = "section" | "methodology";
type Review = { kind: Kind; profile: string; language: "ko" | "en"; workDir: string; job: string | null; jobs: number;
  attempts: Record<string, { unitId: string; tools: Obj[] }> };

const PROFILES = Object.keys(METHODOLOGY_PROFILES);
/** The kernel's refusals when a review's frozen units no longer match the source's structure or contract. */
const STALE = ["Frozen passage coverage differs", "Passage source or contract changed"];
const STALE_ADVICE = "This review's units no longer match the source's structure (corrected with source_structure, or read by a newer "
  + "version). Call section_start or methodology_start again: this review is kept beside the new one, which starts over the current units.";
const object = (properties: Obj, required: string[]) => ({ type: "object", additionalProperties: false, required, properties });
const WORK = DIR("The work_dir returned by open_source.");
const REVIEW = DIR("The review_dir returned by section_start or methodology_start.");

export class PassageModule implements Module {
  constructor(private readonly workspace: Workspace) {}

  tools(): Tool[] {
    return [{
      name: "section_start",
      description: "Start (or continue) a section review of the source's prose: local inconsistencies, shifts of concept, actor "
        + "or scope, unlicensed local inferences and consequential ambiguity, unit by unit. Returns review_dir and the units.",
      inputSchema: object({ work_dir: WORK, language: LANGUAGE }, ["work_dir"]),
    }, {
      name: "methodology_start",
      description: "Start (or continue) a methodology review under one study profile: reconstruct each unit's methods from the "
        + "source, then appraise them against the profile's criteria. Returns review_dir and the units.",
      inputSchema: object({ work_dir: WORK, profile: { type: "string", enum: PROFILES, description: "The study profile." },
        language: LANGUAGE }, ["work_dir", "profile"]),
    }, {
      name: "review_units",
      description: "List the review's units with how many attempts each has and which are complete, and a short summary of the candidates so far.",
      inputSchema: object({ review_dir: REVIEW }, ["review_dir"]),
    }, {
      name: "review_open_unit",
      description: "Open one unit (any order; opening again starts a new attempt). Returns attempt_id, the attempt's contract "
        + "(system text and tools with their parameter schemas), the packaged skill and the packet. Use review_step for the tools.",
      inputSchema: object({ review_dir: REVIEW, unit_id: { type: "string", minLength: 1, maxLength: 80 } }, ["review_dir", "unit_id"]),
    }, {
      name: "review_step",
      description: "Call one of an open attempt's tools (read_segment, read_passages, document_outline, search_source, "
        + "save_method_reconstruction, save_candidate, link_candidate, finish_segment) with its parameters.",
      inputSchema: object({ review_dir: REVIEW, attempt_id: { type: "string", minLength: 1, maxLength: 120 },
        tool: { type: "string", minLength: 1, maxLength: 80 }, params: { type: "object", description: "The tool's parameters, per the contract." } },
        ["review_dir", "attempt_id", "tool", "params"]),
    }, {
      name: "review_finish",
      description: "Close the current traversal (complete when every unit has a completed attempt, otherwise stopped), write "
        + "the report and return a one-line-per-candidate summary to show the user. A later section_start or methodology_start "
        + "begins a new traversal over all units.",
      inputSchema: object({ review_dir: REVIEW }, ["review_dir"]),
    }];
  }

  key(args: Obj) {
    if (typeof args?.review_dir === "string") return this.workspace.resolve(args.review_dir);
    if (typeof args?.work_dir === "string") return this.workspace.resolve(args.work_dir) + "#review";
    return null;
  }

  async call(name: string, args: Obj): Promise<Obj> {
    const tool = this.tools().find(t => t.name === name);
    if (!tool) throw new ToolError(`Unknown tool ${name}`);
    const problem = schemaProblem(args ?? {}, tool.inputSchema);
    if (problem) throw new ToolError(problem);
    try {
      if (name === "section_start" || name === "methodology_start") return await this.start(name === "section_start" ? "section" : "methodology", args);
      const dir = this.workspace.resolve(args.review_dir);
      if (name === "review_units") return await this.units(dir);
      if (name === "review_open_unit") return await this.open(dir, args.unit_id);
      if (name === "review_step") return await this.step(dir, args.attempt_id, args.tool, args.params);
      return await this.finish(dir);
    } catch (error) {
      if (STALE.includes(message(error))) throw new ToolError(STALE_ADVICE);
      throw error instanceof ToolError ? error : new ToolError(message(error), (error as { details?: unknown })?.details ? { details: (error as any).details } : {});
    }
  }

  private files(dir: string) { return { review: path.join(dir, "review.json"), state: path.join(dir, "state.json"), report: path.join(dir, "report.md") }; }
  private read(dir: string): { review: Review; state: Obj } {
    const files = this.files(dir);
    if (!fs.existsSync(files.review)) throw new ToolError("No review in this folder; call section_start or methodology_start first");
    return { review: readJson(files.review), state: readJson(files.state) };
  }
  private write(dir: string, review: Review, state: Obj, sourceName: string) {
    const files = this.files(dir);
    writeJson(files.review, review); writeJson(files.state, state);
    writePrivate(files.report, report(review, state, sourceName));
  }
  private focus(review: Review) { return review.kind === "section" ? "prose" : review.profile; }

  private async start(kind: Kind, args: Obj): Promise<Obj> {
    const { dir: workDir, document, source } = await this.workspace.load(args.work_dir);
    const dir = kind === "section" ? path.join(workDir, "section") : path.join(workDir, "methodology", args.profile);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    let review: Review, state: Obj | null, archived: string | null = null;
    if (fs.existsSync(this.files(dir).review)) ({ review, state } = this.read(dir));
    else { review = { kind, profile: kind === "section" ? "prose" : args.profile, language: args.language ?? "en", workDir, job: null, jobs: 0, attempts: {} }; state = null; }
    if (state && !current(document, state, review)) {
      for (let n = 1; ; n++) if (!fs.existsSync(archived = `${dir}-previous-${n}`)) break;
      fs.renameSync(dir, archived!);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      review = { ...review, job: null, jobs: 0, attempts: {} }; state = null;
    }
    if (args.language) review.language = args.language;
    if (!review.job) {
      review.jobs++; review.job = `scan-${review.jobs}`;
      state = passageStart(document, state, review.job, "passage_scan", null, null, "", this.focus(review), true);
    }
    this.write(dir, review, state!, source.name);
    return { review_dir: dir, kind, profile: review.profile, language: review.language, traversal: review.job,
      ...(archived ? { archived_previous: archived } : {}),
      units: units(document, state!, review), report: this.files(dir).report,
      next: "Open units with review_open_unit (any order). For each attempt, read the contract's system text and skill, call "
        + "read_segment first through review_step, then save findings and finish_segment. A subagent per unit keeps contexts apart." };
  }

  private async units(dir: string): Promise<Obj> {
    const { review, state } = this.read(dir);
    const { document } = await this.workspace.load(review.workDir);
    return { traversal: review.job, units: units(document, state, review),
      summary: withStructure(summary(review, state, this.files(dir).report), document, review.language), show: SHOW, report: this.files(dir).report };
  }

  private async open(dir: string, unitId: string): Promise<Obj> {
    const { review, state } = this.read(dir);
    if (!review.job) throw new ToolError("No traversal is open; call section_start or methodology_start");
    const { document, source } = await this.workspace.load(review.workDir);
    const opened = passageOpenUnit(document, state, review.job, unitId, review.language);
    review.attempts[opened.attemptId] = { unitId, tools: opened.contract.tools };
    this.write(dir, review, opened.state, source.name);
    const { skill, ...contract } = opened.contract;
    return { attempt_id: opened.attemptId, unit_id: unitId, contract, skill: { name: skill.name, content: skill.content }, packet: opened.packet };
  }

  private async step(dir: string, attemptId: string, tool: string, params: Obj): Promise<Obj> {
    const { review, state } = this.read(dir);
    const attempt = review.attempts[attemptId];
    if (!attempt) throw new ToolError("Unknown attempt_id; open the unit with review_open_unit");
    const spec = attempt.tools.find(t => t.name === tool);
    if (!spec) throw new ToolError(`Unknown tool ${tool} for this attempt; use one of ${attempt.tools.map(t => t.name).join(", ")}`);
    const problem = schemaProblem(params, spec.parameters);
    if (problem) throw new ToolError(`Use the declared ${tool} schema: ${problem}`);
    const { document, source } = await this.workspace.load(review.workDir);
    const reply = passageTool(document, state, attemptId, tool, params, review.language);
    this.write(dir, review, reply.state, source.name);
    return { ...reply.result, done: reply.done, ...(reply.done ? { report: this.files(dir).report } : {}) };
  }

  private async finish(dir: string): Promise<Obj> {
    const { review, state } = this.read(dir);
    if (!review.job) throw new ToolError("No traversal is open");
    const { document, source } = await this.workspace.load(review.workDir);
    const job = state.jobs.find((j: Obj) => j.id === review.job);
    const done = new Set(state.attempts.filter((a: Obj) => a.jobId === review.job && a.status === "complete").map((a: Obj) => a.unitId));
    const status = job.unitIds.every((id: string) => done.has(id)) ? "complete" : "stopped";
    const next = passageFinish(document, state, review.job, status, status === "stopped" ? "Closed before every unit was completed" : "");
    const closed = review.job;
    review.job = null;
    this.write(dir, review, next, source.name);
    return { traversal: closed, status, candidates: latestCandidates(next).length,
      summary: withStructure(summary(review, next, this.files(dir).report), document, review.language), show: SHOW, report: this.files(dir).report };
  }
}

/** Whether a review's frozen units still match the source and its structure. */
function current(document: Obj, state: Obj, review: Review): boolean {
  try { passagePlan(document, state, review.kind === "section" ? "prose" : review.profile, true); return true; }
  catch (error) { if (STALE.includes(message(error))) return false; throw error; }
}

function units(document: Obj, state: Obj, review: Review): Obj[] {
  const blocks = new Map<string, Obj>(document.segments.map((s: Obj) => [s.segment_id, s]));
  return passagePlan(document, state, review.kind === "section" ? "prose" : review.profile, true).units.map((u: Obj) => {
    const attempts = state.attempts.filter((a: Obj) => a.unitId === u.id && (a.reviewFocus ?? "prose") === (review.kind === "section" ? "prose" : review.profile));
    return { id: u.id, section: u.section, title: u.title, characters: u.spans.reduce((n: number, s: Obj) => n + s.end - s.start, 0),
      first: blocks.get(u.spans[0]?.blockId)?.locator ?? null,
      attempts: attempts.length, completed: attempts.filter((a: Obj) => a.status === "complete").length,
      running: attempts.filter((a: Obj) => a.status === "running").length };
  });
}

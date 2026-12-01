/**
 * Citation-content check (experimental): does the manuscript's use of a cited work match what the
 * work says? The reference agent kernel (src/core/reference-agent.ts) in three stages the calling
 * agent drives: index (link exact citing claims to bibliography entries), prepare (find the cited
 * work's record and sources at fixed scholarly APIs; the server performs each request and keeps the
 * raw reply) and assess (compare the claim's components with passages actually read). Identity and
 * material checkpoints wait for the user's choice, a PDF or an explicit narrowing. Missing text is
 * never a contradiction; a question is a proposal, not a finding.
 */
import fs from "node:fs";
import path from "node:path";
import { agentAttachPdf, agentCheckpointAction, agentChoose, agentFetch, agentFinish, agentIndexHandoff, agentLeaveUnchecked,
  agentLookupResult, agentPrepareHandoff, agentProgress, agentReadResponse, agentResume, agentStart, agentTask, agentTool } from "../core/reference-agent.ts";
import { referenceAttachPdf, referenceStart } from "../core/reference-review.ts";
import { EXCLUSIVE_POLICY } from "../core/citation-concern.ts";
import { DIR, LANGUAGE, ToolError, message, readJson, schemaProblem, writeJson, writePrivate, type Module, type Obj, type Tool } from "./common.ts";
import type { Workspace } from "./workspace.ts";

type Meta = { language: "ko" | "en"; workDir: string; job: string | null; jobs: number; tasks: number };
type Task = { id: string; jobId: string; stage: string; linkId: string | null; artifact: Obj; tools: Obj[] };

const object = (properties: Obj, required: string[]) => ({ type: "object", additionalProperties: false, required, properties });
const CITATIONS = DIR("The citations_dir returned by citations_start.");
const TEXT = (description: string) => ({ type: "string", minLength: 1, maxLength: 4000, description });
const SAFE = /^[a-zA-Z0-9_-]+$/;

export class CitationsModule implements Module {
  constructor(private readonly workspace: Workspace) {}

  tools(): Tool[] {
    return [{
      name: "citations_start",
      description: "Start (or continue) the experimental citation-content check: index citing claims, prepare each cited work's "
        + "sources at fixed scholarly APIs, and compare the claim with passages actually read. Returns citations_dir.",
      inputSchema: object({ work_dir: DIR("The work_dir returned by open_source."), language: LANGUAGE }, ["work_dir"]),
    }, {
      name: "citations_status",
      description: "The job's links (citing claim and reference IDs) with what is prepared, assessed, left unchecked or deferred, "
        + "any open checkpoint, and the next suggested step. Rewrites citations/report.md.",
      inputSchema: object({ citations_dir: CITATIONS }, ["citations_dir"]),
    }, {
      name: "citations_task",
      description: "Open a stage: index (no link_id), prepare or assess (with link_id). Returns task_id, the stage's contract "
        + "(system text and tool schemas), the packaged skill and the packet. Use citations_step for the tools.",
      inputSchema: object({ citations_dir: CITATIONS, stage: { type: "string", enum: ["index", "prepare", "assess"] },
        link_id: { type: "string", minLength: 1, maxLength: 80 } }, ["citations_dir", "stage"]),
    }, {
      name: "citations_step",
      description: "Call one of an open task's tools with its parameters. When the tool reserves a scholarly lookup, the server "
        + "makes that one fixed request, saves the raw reply and returns what it found.",
      inputSchema: object({ citations_dir: CITATIONS, task_id: { type: "string", minLength: 1, maxLength: 120 },
        tool: { type: "string", minLength: 1, maxLength: 80 }, params: { type: "object", description: "The tool's parameters, per the contract." } },
        ["citations_dir", "task_id", "tool", "params"]),
    }, {
      name: "citations_checkpoint",
      description: "Answer an open checkpoint: choose_identity (candidate_id), attach_pdf (reference_id and an absolute PDF path "
        + "the user supplied), defer, use_available (narrow to the sources at hand) or stop, each with a reason. The job resumes "
        + "when the answer changes what is available.",
      inputSchema: object({ citations_dir: CITATIONS,
        action: { type: "string", enum: ["choose_identity", "attach_pdf", "defer", "use_available", "stop"] },
        reason: TEXT("Why this answer; kept with the record."), candidate_id: { type: "string", minLength: 1, maxLength: 200 },
        reference_id: { type: "string", minLength: 1, maxLength: 80 }, path: DIR("Absolute path to a local PDF of the cited work.") },
        ["citations_dir", "action", "reason"]),
    }, {
      name: "citations_leave_unchecked",
      description: "Record that one link will not be compared, with the stage and reason.",
      inputSchema: object({ citations_dir: CITATIONS, link_id: { type: "string", minLength: 1, maxLength: 80 },
        stage: { type: "string", enum: ["index", "prepare", "assess"] }, reason: TEXT("Why the link is left unchecked.") },
        ["citations_dir", "link_id", "stage", "reason"]),
    }, {
      name: "citations_finish",
      description: "Close the job (complete, stopped or failed) and write the report. citations_start later begins a new job.",
      inputSchema: object({ citations_dir: CITATIONS, status: { type: "string", enum: ["complete", "stopped", "failed"] },
        error: { type: "string", maxLength: 4000 } }, ["citations_dir", "status"]),
    }];
  }

  key(args: Obj) {
    if (typeof args?.citations_dir === "string") return this.workspace.resolve(args.citations_dir);
    if (typeof args?.work_dir === "string") return this.workspace.resolve(args.work_dir) + "#citations";
    return null;
  }

  async call(name: string, args: Obj): Promise<Obj> {
    const tool = this.tools().find(t => t.name === name);
    if (!tool) throw new ToolError(`Unknown tool ${name}`);
    const problem = schemaProblem(args ?? {}, tool.inputSchema);
    if (problem) throw new ToolError(problem);
    try {
      if (name === "citations_start") return await this.start(args);
      const dir = this.workspace.resolve(args.citations_dir);
      if (name === "citations_status") return await this.status(dir);
      if (name === "citations_task") return await this.task(dir, args.stage, args.link_id ?? null);
      if (name === "citations_step") return await this.step(dir, args.task_id, args.tool, args.params);
      if (name === "citations_checkpoint") return await this.checkpoint(dir, args);
      if (name === "citations_leave_unchecked") return await this.mutate(dir, (document, state, meta) =>
        agentLeaveUnchecked(document, state, this.job(meta), args.link_id, args.stage, args.reason));
      return await this.finish(dir, args.status, args.error ?? "");
    } catch (error) {
      if (error instanceof ToolError) throw error;
      const details = (error as { details?: unknown })?.details;
      throw new ToolError(message(error), details ? { details } : {});
    }
  }

  private files(dir: string) { return { meta: path.join(dir, "meta.json"), state: path.join(dir, "state.json"), report: path.join(dir, "report.md") }; }
  private read(dir: string): { meta: Meta; state: Obj } {
    const files = this.files(dir);
    if (!fs.existsSync(files.meta)) throw new ToolError("No citation check in this folder; call citations_start first");
    return { meta: readJson(files.meta), state: readJson(files.state) };
  }
  private save(dir: string, meta: Meta, state: Obj, sourceName: string) {
    const files = this.files(dir);
    writeJson(files.meta, meta); writeJson(files.state, state);
    writePrivate(files.report, report(state, meta, sourceName));
  }
  private job(meta: Meta): string {
    if (!meta.job) throw new ToolError("No citation job is open; call citations_start");
    return meta.job;
  }
  private async mutate(dir: string, change: (document: Obj, state: Obj, meta: Meta) => Obj): Promise<Obj> {
    const { meta, state } = this.read(dir);
    const { document, source } = await this.workspace.load(meta.workDir);
    const next = change(document, state, meta);
    this.save(dir, meta, next, source.name);
    return this.summary(document, next, meta);
  }

  private async start(args: Obj): Promise<Obj> {
    const { dir: workDir, document, source } = await this.workspace.load(args.work_dir);
    const dir = path.join(workDir, "citations");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    let meta: Meta, state: Obj | null = null;
    if (fs.existsSync(this.files(dir).meta)) ({ meta, state } = this.read(dir));
    else meta = { language: args.language ?? "ko", workDir, job: null, jobs: 0, tasks: 0 };
    if (args.language) meta.language = args.language;
    if (!meta.job) {
      meta.jobs++; meta.job = `job-${meta.jobs}`;
      state = agentStart(document, state, meta.job, referenceStart(document).entries, null, null, "", EXCLUSIVE_POLICY);
    }
    this.save(dir, meta, state!, source.name);
    return { citations_dir: dir, job_id: meta.job, language: meta.language, ...this.summary(document, state!, meta),
      next: "Open the index stage with citations_task (stage index), read the manuscript and propose links for exact citing claims, "
        + "then prepare and assess each link." };
  }

  private summary(document: Obj, state: Obj, meta: Meta): Obj {
    const job = state.jobs.find((j: Obj) => j.id === meta.job) ?? state.jobs.at(-1);
    if (!job) return { status: "none" };
    const links = job.links.map((link: Obj) => ({ id: link.id, claim: link.claim?.quote, referenceIds: link.referenceIds,
      prepared: job.prepared.includes(link.id), assessed: job.assessments.some((a: Obj) => a.linkId === link.id),
      unchecked: job.uncheckedLinks?.find((u: Obj) => u.linkId === link.id)?.reason ?? null,
      deferred: (job.deferredLinks ?? []).includes(link.id) }));
    const open = links.find((l: Obj) => !l.assessed && !l.unchecked && !l.deferred);
    const checkpoint = job.status === "awaiting_user" && job.checkpoint ? { id: job.checkpoint.id, kind: job.checkpoint.kind,
      linkId: job.checkpoint.linkId, need: job.checkpoint.need, actions: job.checkpoint.actions } : null;
    const next = checkpoint ? `Answer checkpoint ${checkpoint.id} with citations_checkpoint (${checkpoint.actions.join(", ")}).`
      : job.status !== "running" ? "This job is closed; citations_start begins a new one."
      : !job.indexFinished ? "Index: citations_task stage index."
      : open ? `${open.prepared ? "Assess" : "Prepare"} link ${open.id}: citations_task stage ${open.prepared ? "assess" : "prepare"}.`
      : "Every link is assessed, unchecked or deferred: citations_finish.";
    void document;
    return { job_id: job.id, status: job.status, indexFinished: job.indexFinished, lookups: job.networkCount ?? 0, links, checkpoint, next };
  }

  private async status(dir: string): Promise<Obj> {
    const { meta, state } = this.read(dir);
    const { document, source } = await this.workspace.load(meta.workDir);
    this.save(dir, meta, state, source.name);
    return { ...this.summary(document, state, meta), report: this.files(dir).report };
  }

  private taskFile(dir: string, id: string) {
    if (!SAFE.test(id)) throw new ToolError("Unknown task_id");
    return path.join(dir, "tasks", `${id}.json`);
  }

  private async task(dir: string, stage: string, linkId: string | null): Promise<Obj> {
    const { meta, state } = this.read(dir);
    const jobId = this.job(meta);
    const { document, source } = await this.workspace.load(meta.workDir);
    let current = state;
    if (stage === "assess") {
      if (!linkId) throw new ToolError("assess needs link_id");
      const handoff = agentPrepareHandoff(document, current, jobId, linkId);
      if (!handoff.ready) throw new ToolError("This link's sources are not prepared yet; run the prepare stage first",
        { acquisition: agentProgress(document, current, jobId, linkId, meta.language) });
      current = handoff.state;
    }
    const opened = agentTask(document, current, jobId, stage, linkId, meta.language);
    meta.tasks++;
    const id = `task-${meta.tasks}`;
    fs.mkdirSync(path.join(dir, "tasks"), { recursive: true, mode: 0o700 });
    const task: Task = { id, jobId, stage, linkId, artifact: opened.artifact, tools: opened.contract.tools };
    writeJson(this.taskFile(dir, id), task);
    this.save(dir, meta, current, source.name);
    const { skill, ...contract } = opened.contract;
    return { task_id: id, stage, link_id: linkId, contract, skill: { name: skill.name, content: skill.content }, packet: opened.packet };
  }

  private async step(dir: string, taskId: string, name: string, params: Obj): Promise<Obj> {
    const { meta, state } = this.read(dir);
    const file = this.taskFile(dir, taskId);
    if (!fs.existsSync(file)) throw new ToolError("Unknown task_id; open a stage with citations_task");
    const task: Task = readJson(file);
    const spec = task.tools.find(t => t.name === name);
    if (!spec) throw new ToolError(`Unknown tool ${name} for this task; use one of ${task.tools.map(t => t.name).join(", ")}`);
    const problem = schemaProblem(params, spec.parameters);
    if (problem) throw new ToolError(`Use the declared ${name} schema: ${problem}`);
    const { document, source } = await this.workspace.load(meta.workDir);
    let reply = agentTool(document, state, task.artifact, name, params, meta.language) as Obj;
    if (reply.rawRequest) {
      const { jobId, id } = reply.rawRequest;
      if (![jobId, id].every(v => typeof v === "string" && SAFE.test(v))) throw new ToolError("Invalid saved raw-response identity");
      const saved = path.join(dir, "responses", `${jobId}-${id}.json`);
      if (!fs.existsSync(saved) || !fs.lstatSync(saved).isFile()) throw new ToolError("The saved raw response is missing");
      reply = agentReadResponse(document, state, task.artifact, name, params, readJson(saved), meta.language) as Obj;
    }
    let current: Obj = reply.state;
    task.artifact = reply.artifact;
    const result: Obj = { ...reply.result };
    if (reply.request) {
      // Save the reserved request before sending it; then the one fixed request; then its raw reply.
      writeJson(this.files(dir).state, current);
      const response = await agentFetch(document, current, reply.request.id);
      const responses = path.join(dir, "responses");
      fs.mkdirSync(responses, { recursive: true, mode: 0o700 });
      writeJson(path.join(responses, `${reply.request.jobId}-${reply.request.id}.json`), response);
      current = agentLookupResult(document, current, reply.request.id, response);
      const record = current.lookups.find((l: Obj) => l.id === reply.request.id);
      const candidateId = record.request.candidateId;
      const job = current.jobs.find((j: Obj) => j.id === task.jobId);
      Object.assign(result, { outcome: record.status, candidates: record.candidates ?? result.candidates,
        ...(candidateId ? { binding: Object.values(job.bindings).find((b: any) => b.candidateId === candidateId),
          sources: current.sources.filter((s: Obj) => s.candidateId === candidateId).map((s: Obj) => ({ id: s.id, kind: s.kind, warnings: s.warnings, version: s.version })) } : {}),
        sourceInformation: { locations: record.locations, warnings: record.warnings, error: record.error ?? record.response?.error },
        rawResponses: [{ lookupId: record.id, provider: record.request.provider, kind: record.request.kind, status: record.status, sha256: record.response?.sha256 }] });
    }
    let done = !!reply.done;
    if (task.stage === "index" && !done) {
      const handoff = agentIndexHandoff(document, current, task.artifact, meta.language) as Obj;
      if (handoff.closed) { current = handoff.state; task.artifact = handoff.artifact; done = true; result.boundary = handoff.result; }
    }
    if (task.stage !== "index" && !done) {
      result.acquisition = agentProgress(document, current, task.jobId, task.linkId, meta.language) as Obj;
      result.morePaths = result.acquisition.nextActions.length > 0;
    }
    if (task.stage === "prepare" && done) {
      const job = current.jobs.find((j: Obj) => j.id === task.jobId);
      if (job.status === "running") {
        const handoff = agentPrepareHandoff(document, current, task.jobId, task.linkId);
        current = handoff.state; result.prepared = handoff.ready;
      }
    }
    writeJson(file, task);
    this.save(dir, meta, current, source.name);
    return { ...result, done, ...(task.artifact.transition ? { transition: task.artifact.transition } : {}),
      job: this.summary(document, current, meta) };
  }

  private async checkpoint(dir: string, args: Obj): Promise<Obj> {
    const { meta, state } = this.read(dir);
    const jobId = this.job(meta);
    const { document, source } = await this.workspace.load(meta.workDir);
    const job = state.jobs.find((j: Obj) => j.id === jobId);
    const cp = job.checkpoint;
    let next: Obj;
    if (args.action === "choose_identity") {
      if (!args.candidate_id) throw new ToolError("choose_identity needs candidate_id");
      next = agentChoose(document, state, jobId, args.candidate_id, args.reason);
    } else if (args.action === "attach_pdf") {
      if (!args.reference_id || !args.path) throw new ToolError("attach_pdf needs reference_id and path");
      const parsed = await referenceAttachPdf(document, referenceStart(document), args.reference_id, this.workspace.resolve(args.path));
      next = agentAttachPdf(document, state, jobId, args.reference_id, parsed.pdfs.at(-1), args.reason);
    } else {
      if (!cp || job.status !== "awaiting_user") throw new ToolError("No checkpoint is open");
      next = agentCheckpointAction(document, state, jobId, cp.id, args.action, args.reason);
    }
    let resumed = false, resumeError: string | null = null;
    const after = next.jobs.find((j: Obj) => j.id === jobId);
    if (after.status === "awaiting_user" && after.checkpoint) {
      try { next = agentResume(document, next, jobId, after.checkpoint.id); resumed = true; }
      catch (error) { resumeError = message(error); }
    }
    this.save(dir, meta, next, source.name);
    return { resumed, ...(resumeError ? { notResumed: resumeError } : {}), job: this.summary(document, next, meta) };
  }

  private async finish(dir: string, status: string, error: string): Promise<Obj> {
    const { meta, state } = this.read(dir);
    const jobId = this.job(meta);
    const { document, source } = await this.workspace.load(meta.workDir);
    const next = agentFinish(document, state, jobId, status, error);
    const summary = this.summary(document, next, meta);
    meta.job = null;
    this.save(dir, meta, next, source.name);
    return { ...summary, report: this.files(dir).report };
  }
}

const line = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();
const quote = (q: Obj) => `> ${line(q.quote ?? q.text)}${q.locator ? ` (${line(q.locator)})` : ""}`;

/** The readable report of the latest job: each link's claim, references and comparison. */
export function report(state: Obj, meta: Meta, sourceName: string): string {
  const job = state.jobs.find((j: Obj) => j.id === meta.job) ?? state.jobs.at(-1);
  const out = [`# Citation check: ${line(sourceName)}`, "",
    "Experimental. Each comparison rests only on passages actually read; missing or unobtained text is not a contradiction, "
      + "and a question is a proposal, not a finding.", ""];
  if (!job) return out.join("\n") + "\n";
  out.push(`Job ${job.id}: ${job.status}${job.indexFinished ? "" : " (index not finished)"} · lookups made: ${job.networkCount ?? 0}`, "");
  for (const link of job.links) {
    out.push(`## ${line(link.id)}: ${(link.referenceIds ?? []).join(", ")}`, "", quote(link.claim ?? {}), "");
    const unchecked = job.uncheckedLinks?.find((u: Obj) => u.linkId === link.id);
    if (unchecked) out.push(`Left unchecked at ${line(unchecked.stage)}: ${line(unchecked.reason)}`, "");
    if ((job.deferredLinks ?? []).includes(link.id)) out.push("Deferred.", "");
    for (const a of job.assessments.filter((x: Obj) => x.linkId === link.id)) {
      const labels = [`verdict: ${a.verdict}`, a.concernDisposition, a.meaningReview?.status === "model_resolved" && "rests on a model-resolved manuscript meaning",
        a.stale && "sources changed since"].filter(Boolean);
      out.push(`### ${line(a.id)}`, "", `*${labels.join(" · ")}*`, "");
      if (a.question) out.push(`**Question.** ${line(a.question)}`, "");
      out.push(`**Reason.** ${line(a.reason)}`, "", `**Limits.** ${line(a.limits)}`, "");
      for (const c of a.components ?? []) {
        out.push(`- ${line(c.componentId)}: ${line(c.verdict)}. ${line(c.reason)}`);
        for (const e of c.evidence ?? []) out.push(`  ${quote(e)}`);
      }
      out.push("");
    }
  }
  if (job.status === "awaiting_user" && job.checkpoint)
    out.push("## Open checkpoint", "", `${line(job.checkpoint.kind)} for ${line(job.checkpoint.linkId)}: ${line(job.checkpoint.need)}`, "");
  return out.join("\n") + "\n";
}

/**
 * Argument draft: the core kernel (src/core/argument-backbone.ts) driven by whichever agent calls
 * the plugin's tools. Each draft lives in <work_dir>/argument/draft-N/: its state, backbone.json and
 * draft.md. draft_submit returns a short one-line-per-item summary for the conversation. Outputs are checked for validity (schemas, issued selectors, links, an unchanged source);
 * how the agent works is not limited: a rejected call is reported and the draft goes on, and a
 * later submission replaces the saved views. No model is called and no network request is made.
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { backboneContract, backboneStart, backboneTool, BACKBONE_LIMITS, BACKBONE_VERSION, type BackboneState } from "../core/argument-backbone.ts";
import { draftMarkdown, screenSummary, type Language } from "./argument-summary.ts";
import { DIR, LANGUAGE, ToolError, message, readJson, schemaProblem, writeJson, writePrivate, type Module, type Obj, type Tool } from "./common.ts";
import type { Workspace } from "./workspace.ts";
import { withStructure } from "./structure-summary.ts";

export const DRAFT_POLICY = "argument-draft-plugin-2";
const SESSION = "session.json";
/** MCP tool name → kernel tool name. */
const KERNEL: Record<string, string> = {
  draft_outline: "document_outline", draft_read_group: "read_group", draft_reading_status: "reading_status",
  draft_submit: "submit_backbone", draft_finish_incomplete: "finish_incomplete",
};

export type DraftSession = {
  policy: typeof DRAFT_POLICY; kernel: typeof BACKBONE_VERSION; draftId: string; language: Language; workDir: string;
  status: "reading" | "complete" | "incomplete"; submissions: number; toolCalls: number;
  started: string; saved?: string; outputs?: Record<string, string>; backbone: BackboneState;
};

export class ArgumentModule implements Module {
  constructor(private readonly workspace: Workspace) {}

  tools(): Tool[] {
    const contract = backboneContract("en"); // English schemas are the roomier ones; each draft is checked in its own language.
    const draftDir = DIR("The draft_dir returned by draft_start.");
    const kernel = Object.entries(KERNEL).map(([name, inner]) => {
      const tool = contract.tools.find(t => t.name === inner)!;
      return { name, description: tool.description + (name === "draft_submit"
          ? " Fields are the draft itself; selectionIds must be ones draft_read_group issued in this draft." : ""),
        inputSchema: { ...tool.parameters, properties: { draft_dir: draftDir, ...tool.parameters.properties },
          required: ["draft_dir", ...tool.parameters.required] } };
    });
    return [{
      name: "draft_start",
      description: "Begin a provisional, source-linked draft of the source's main argument. Returns draft_dir and the drafting "
        + "instructions for the draft_* tools. Nothing is sent anywhere by this tool.",
      inputSchema: { type: "object", additionalProperties: false, required: ["work_dir"], properties: {
        work_dir: DIR("The work_dir returned by open_source."), language: LANGUAGE,
      } },
    }, ...kernel];
  }

  key(args: Obj) { return typeof args?.draft_dir === "string" ? this.workspace.resolve(args.draft_dir) : null; }

  async call(name: string, args: Obj): Promise<Obj> {
    if (name === "draft_start") return this.start(args);
    if (!Object.hasOwn(KERNEL, name)) throw new ToolError(`Unknown tool ${name}`);
    if (typeof args?.draft_dir !== "string") throw new ToolError("draft_dir is required");
    return this.kernel(this.workspace.resolve(args.draft_dir), name, args);
  }

  private async start(args: Obj): Promise<Obj> {
    const problem = schemaProblem(args ?? {}, this.tools()[0].inputSchema);
    if (problem) throw new ToolError(problem);
    const { dir: workDir, document } = await this.workspace.load(args.work_dir);
    const language: Language = args.language ?? "en";
    const root = path.join(workDir, "argument");
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    let n = 1;
    while (fs.existsSync(path.join(root, `draft-${n}`))) n++;
    const dir = path.join(root, `draft-${n}`);
    fs.mkdirSync(dir, { mode: 0o700 });
    const draftId = randomUUID(), contract = backboneContract(language);
    const session: DraftSession = { policy: DRAFT_POLICY, kernel: BACKBONE_VERSION, draftId, language, workDir,
      status: "reading", submissions: 0, toolCalls: 0, started: this.workspace.clock(), backbone: backboneStart(document, draftId) };
    this.save(dir, session);
    this.event(dir, { start: true, language });
    return { draft_dir: dir, language, status: session.status,
      capacities: { steps: BACKBONE_LIMITS.steps, connections: BACKBONE_LIMITS.connections, supportingMaterial: BACKBONE_LIMITS.supportingMaterial },
      next: "Use `instructions` as the drafting guide. Call draft_outline with after:null, read groups with draft_read_group "
        + "(follow each nextCursor), then draft_submit. A rejected call can be fixed and repeated; a later submission replaces the saved views.",
      instructions: contract.system };
  }

  private load(dir: string): DraftSession {
    const file = path.join(dir, SESSION);
    if (!fs.existsSync(file)) throw new ToolError("No argument draft in this folder; call draft_start first");
    const session = readJson(file) as DraftSession;
    if (session.policy !== DRAFT_POLICY || session.kernel !== BACKBONE_VERSION) throw new ToolError("This folder holds a draft from another version");
    return session;
  }

  private save(dir: string, session: DraftSession) { writeJson(path.join(dir, SESSION), session); }
  private event(dir: string, data: Obj) {
    fs.appendFileSync(path.join(dir, "events.jsonl"), JSON.stringify({ at: this.workspace.clock(), ...data }) + "\n", { mode: 0o600 });
  }

  private async kernel(dir: string, name: string, args: Obj): Promise<Obj> {
    const session = this.load(dir), inner = KERNEL[name];
    session.toolCalls++;
    const { draft_dir: _dir, ...params } = args;
    const tool = backboneContract(session.language).tools.find(t => t.name === inner)!;
    const reject = (text: string, details?: unknown) => {
      this.event(dir, { tool: name, accepted: false, error: text });
      this.save(dir, session);
      return new ToolError(text, details ? { details } : {});
    };
    const problem = schemaProblem(params, tool.parameters);
    if (problem) throw reject(`Use the declared ${name} schema: ${problem}`);
    let reply: { state: BackboneState; result: Obj; done: boolean }, document: Obj;
    try {
      ({ document } = await this.workspace.load(session.workDir));
      reply = backboneTool(document, session.backbone, inner, params, session.language);
    } catch (error) {
      throw reject(message(error), (error as { details?: unknown })?.details);
    }
    session.backbone = reply.state;
    this.event(dir, { tool: name, accepted: true, saved: reply.done });
    if (!reply.done) { this.save(dir, session); return reply.result; }
    const result = reply.result, outputs = await this.write(dir, session, result);
    session.outputs = outputs; session.status = result.status === "complete" ? "complete" : "incomplete";
    session.submissions++; session.saved = this.workspace.clock();
    this.save(dir, session);
    return { status: session.status, submission: session.submissions,
      summary: withStructure(screenSummary(result, session.language, outputs.markdown), document, session.language),
      show: "Start your reply with `summary`, exactly as written: the same lines and markdown, nothing changed, reordered or left out. "
        + "Any explanation of your own comes after it, briefly. Point to outputs.markdown for the full draft.",
      outputs, coverage: result.coverage ?? null,
      note: "Saved. The draft is provisional and unreviewed. Submitting again replaces these files." };
  }

  private async write(dir: string, session: DraftSession, result: Obj): Promise<Record<string, string>> {
    const { source } = await this.workspace.load(session.workDir);
    const files = { markdown: path.join(dir, "draft.md"), json: path.join(dir, "backbone.json") };
    writeJson(files.json, result);
    writePrivate(files.markdown, draftMarkdown(result, { language: session.language, sourceName: source.name,
      sourceSha256: source.sha256, generated: this.workspace.clock() }));
    return files;
  }

}

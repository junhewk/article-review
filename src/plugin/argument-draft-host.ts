/**
 * The argument-draft plugin's host: the same core kernel the app's runner uses
 * (src/core/argument-backbone.ts), driven by whichever agent calls the plugin's MCP tools instead of
 * the app's locked pi session. Review rules stay in the core. This host keeps each draft's state on
 * disk, applies the core's execution policy (bounded input corrections, one terminal submission) and
 * writes readable views. It never calls a model and makes no network request.
 *
 * What it cannot enforce: which model reads the source, how many requests or tokens the calling agent
 * spends, or whether the agent runs in a fresh context. Those belong to the host agent and its user.
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { backboneContract, backboneStart, backboneTool, BACKBONE_LIMITS, BACKBONE_VERSION, type BackboneState } from "../core/argument-backbone.ts";
import { CorrectableToolInput, ReviewError } from "../core/errors.ts";
import { openDocument, type Document } from "../core/findings.ts";
import { SUPPORTED_EXTENSIONS } from "../core/parsers.ts";
import { backboneText } from "../backbone-text.ts";
import { draftHtml, draftMermaid, type Language } from "./argument-draft-render.ts";

type Obj = Record<string, any>;
export const PLUGIN_POLICY = "argument-draft-plugin-1";
const SESSION = "session.json";
const KERNEL_TOOLS = ["document_outline", "read_group", "reading_status", "submit_backbone", "finish_incomplete"] as const;
export type KernelTool = (typeof KERNEL_TOOLS)[number];

export type DraftSession = {
  policy: typeof PLUGIN_POLICY; kernel: typeof BACKBONE_VERSION; draftId: string; language: Language;
  source: { path: string; name: string; sha256: string; format: string; pages: number | null; blocks: number; warnings: string[] };
  status: "reading" | "complete" | "incomplete" | "failed"; corrections: number; maxCorrections: number; toolCalls: number;
  started: string; finished?: string; error?: string; outputs?: Record<string, string>; backbone: BackboneState;
};

/** A tool rejection the caller sees as an MCP tool error; `ended` says whether the draft can go on. */
export class DraftToolError extends Error {
  readonly payload: Obj;
  constructor(message: string, details: Obj = {}) { super(message); this.name = "DraftToolError"; this.payload = { error: message, ...details }; }
}

/** The JSON Schema subset the core's tool parameters use, with the failing path in the message. */
export function schemaProblem(value: unknown, schema: Obj, at = "$"): string | null {
  const types: string[] = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (value === null) return types.includes("null") ? null : `${at}: null is not allowed`;
  if (types.includes("object")) {
    if (typeof value !== "object" || Array.isArray(value)) return `${at}: expected an object`;
    const keys = Object.keys(value as Obj), allowed = Object.keys(schema.properties ?? {});
    const extra = keys.find(k => !allowed.includes(k));
    if (extra && schema.additionalProperties === false) return `${at}.${extra}: unexpected field`;
    const missing = (schema.required ?? []).find((k: string) => !keys.includes(k));
    if (missing) return `${at}.${missing}: required field missing`;
    for (const [key, child] of Object.entries(schema.properties ?? {})) {
      if (!keys.includes(key)) continue;
      const problem = schemaProblem((value as Obj)[key], child as Obj, `${at}.${key}`);
      if (problem) return problem;
    }
    return null;
  }
  if (types.includes("array")) {
    if (!Array.isArray(value)) return `${at}: expected an array`;
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return `${at}: at most ${schema.maxItems} items`;
    for (const [i, item] of value.entries()) { const problem = schemaProblem(item, schema.items, `${at}[${i}]`); if (problem) return problem; }
    return null;
  }
  if (types.includes("string")) {
    if (typeof value !== "string") return `${at}: expected a string`;
    const length = [...value].length;
    // The core treats whitespace-only text as missing.
    if ((schema.minLength ?? 0) > 0 && !value.trim()) return `${at}: text is empty`;
    if (schema.maxLength !== undefined && length > schema.maxLength) return `${at}: at most ${schema.maxLength} characters (got ${length})`;
    if (schema.enum && !schema.enum.includes(value)) return `${at}: one of ${schema.enum.join(", ")}`;
    return null;
  }
  if (types.includes("integer")) {
    if (!Number.isSafeInteger(value)) return `${at}: expected an integer`;
    if (schema.minimum !== undefined && (value as number) < schema.minimum) return `${at}: at least ${schema.minimum}`;
    if (schema.maximum !== undefined && (value as number) > schema.maximum) return `${at}: at most ${schema.maximum}`;
    return null;
  }
  return `${at}: unsupported value`;
}

const now = () => new Date().toISOString();
function writePrivate(file: string, text: string) {
  fs.writeFileSync(file + ".tmp", text, { mode: 0o600 });
  fs.renameSync(file + ".tmp", file);
}
const slug = (name: string) => name.replace(/\.[^.]+$/, "").normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 48) || "source";
const stamp = () => now().replace(/[-:]/g, "").replace(/\..+$/, "").replace("T", "-");

export class ArgumentDraftHost {
  private documents = new Map<string, Document>();
  private queues = new Map<string, Promise<unknown>>();
  constructor(private readonly options: { cwd?: string; clock?: () => string } = {}) {}

  /** The MCP tool list: start_draft plus the core's five kernel tools, each bound to a draft folder. */
  tools() {
    const contract = backboneContract("en"); // English schemas are the roomier ones; each draft is checked in its own language.
    const draftDir = { type: "string", minLength: 1, maxLength: 4096, description: "The draft_dir returned by start_draft." };
    const kernel = contract.tools.map(tool => ({
      name: tool.name,
      description: tool.description + (tool.name === "submit_backbone"
        ? " Fields are the draft itself; selectionIds must be ones issued by read_group in this draft." : ""),
      inputSchema: { ...tool.parameters, properties: { draft_dir: draftDir, ...tool.parameters.properties },
        required: ["draft_dir", ...tool.parameters.required] },
    }));
    return [{
      name: "start_draft",
      description: "Open a local source file (PDF, DOCX, XLSX, Markdown or text) and begin one provisional argument draft. "
        + "Returns draft_dir and the drafting instructions that govern the remaining tools. Nothing is sent anywhere by this tool.",
      inputSchema: { type: "object", additionalProperties: false, required: ["path"], properties: {
        path: { type: "string", minLength: 1, maxLength: 4096, description: "Absolute path to the source file." },
        language: { type: "string", enum: ["ko", "en"], description: "Language of the draft's prose (default ko). Quotations stay in the source language." },
        out_dir: { type: "string", minLength: 1, maxLength: 4096, description: "Absolute path of a new or empty folder for this draft. Default: argument-drafts/<name>-<time> beside the source file." },
      } },
    }, ...kernel];
  }

  async call(name: string, args: Obj): Promise<Obj> {
    if (name === "start_draft") return this.start(args);
    if (!(KERNEL_TOOLS as readonly string[]).includes(name)) throw new DraftToolError(`Unknown tool ${name}`);
    const dir = typeof args?.draft_dir === "string" ? path.resolve(this.options.cwd ?? process.cwd(), args.draft_dir) : "";
    if (!dir) throw new DraftToolError("draft_dir is required");
    // One draft's calls run in order: reading issues selectors into shared state.
    const prior = this.queues.get(dir) ?? Promise.resolve();
    const run = prior.catch(() => undefined).then(() => this.kernel(dir, name as KernelTool, args));
    this.queues.set(dir, run);
    try { return await run; } finally { if (this.queues.get(dir) === run) this.queues.delete(dir); }
  }

  private clock() { return this.options.clock?.() ?? now(); }

  private async start(args: Obj): Promise<Obj> {
    const problem = schemaProblem(args ?? {}, this.tools()[0].inputSchema);
    if (problem) throw new DraftToolError(problem);
    const cwd = this.options.cwd ?? process.cwd();
    const file = path.resolve(cwd, args.path), language: Language = args.language ?? "ko";
    if (!SUPPORTED_EXTENSIONS.has(path.extname(file).toLowerCase()))
      throw new DraftToolError(`Unsupported source format; use one of ${[...SUPPORTED_EXTENSIONS].join(", ")}`);
    let document: Document;
    try { document = await openDocument(file); }
    catch (error) { throw new DraftToolError(error instanceof Error ? error.message : String(error)); }
    if (!document.segments.length) throw new DraftToolError("The source has no readable text", { warnings: document.warnings });
    // Beside the source by default: an MCP host may start this server in its own plugin folder.
    const dir = path.resolve(cwd, args.out_dir ?? path.join(path.dirname(document.path), "argument-drafts", `${slug(path.basename(file))}-${stamp()}`));
    if (fs.existsSync(dir) && (!fs.statSync(dir).isDirectory() || fs.readdirSync(dir).length))
      throw new DraftToolError("Choose a new or empty out_dir; a draft cannot restart an earlier one", { out_dir: dir });
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const draftId = randomUUID(), contract = backboneContract(language);
    const session: DraftSession = { policy: PLUGIN_POLICY, kernel: BACKBONE_VERSION, draftId, language,
      source: { path: document.path, name: path.basename(document.path), sha256: document.sha256, format: document.format,
        pages: document.page_count, blocks: document.segments.length, warnings: document.warnings },
      status: "reading", corrections: 0, maxCorrections: contract.execution.maxInputCorrections, toolCalls: 0,
      started: this.clock(), backbone: backboneStart(document, draftId) };
    this.documents.set(document.path, document);
    this.save(dir, session);
    this.event(dir, { start: true, source: session.source.name, sha256: document.sha256, language });
    return { draft_dir: dir, source: session.source, language, status: session.status,
      purpose: contract.purpose, semanticCertification: contract.semanticCertification, autoLogicalCorrection: contract.autoLogicalCorrection,
      capacities: { steps: BACKBONE_LIMITS.steps, connections: BACKBONE_LIMITS.connections, supportingMaterial: BACKBONE_LIMITS.supportingMaterial },
      inputCorrectionAllowance: session.maxCorrections,
      next: "Follow `instructions` as the drafting contract. Call document_outline with after:null, read every group to the end with read_group, then submit_backbone once.",
      instructions: contract.system };
  }

  private load(dir: string): DraftSession {
    const file = path.join(dir, SESSION);
    if (!fs.existsSync(file)) throw new DraftToolError("No argument draft in this folder; call start_draft first");
    const session = JSON.parse(fs.readFileSync(file, "utf8")) as DraftSession;
    if (session.policy !== PLUGIN_POLICY || session.kernel !== BACKBONE_VERSION)
      throw new DraftToolError("This folder holds a draft from another policy");
    return session;
  }

  private save(dir: string, session: DraftSession) { writePrivate(path.join(dir, SESSION), JSON.stringify(session, null, 2) + "\n"); }
  private event(dir: string, data: Obj) {
    fs.appendFileSync(path.join(dir, "events.jsonl"), JSON.stringify({ at: this.clock(), ...data }) + "\n", { mode: 0o600 });
  }

  private async document(session: DraftSession): Promise<Document> {
    const cached = this.documents.get(session.source.path);
    if (cached?.sha256 === session.source.sha256) return cached;
    const document = await openDocument(session.source.path);
    if (document.sha256 !== session.source.sha256) throw new ReviewError("The source file changed after this draft began");
    this.documents.set(document.path, document);
    return document;
  }

  private end(dir: string, session: DraftSession, status: DraftSession["status"], error?: string) {
    session.status = status; session.finished = this.clock();
    if (error) session.error = error;
    this.save(dir, session);
  }

  private async kernel(dir: string, name: KernelTool, args: Obj): Promise<Obj> {
    const session = this.load(dir);
    if (session.status !== "reading")
      throw new DraftToolError(`This draft has ended (${session.status}); start a new draft to try again`,
        { status: session.status, ended: true, outputs: session.outputs ?? null });
    session.toolCalls++;
    const { draft_dir: _dir, ...params } = args;
    const contract = backboneContract(session.language), tool = contract.tools.find(t => t.name === name)!;
    const reject = (message: string, details?: unknown) => {
      // The core's bounded correction policy: each rejected input counts; past the allowance the draft ends.
      session.corrections++;
      const correctable = session.corrections <= session.maxCorrections;
      this.event(dir, { tool: name, accepted: false, correction: session.corrections, correctable, error: message });
      if (!correctable) this.end(dir, session, "failed", `Tool input correction allowance exhausted: ${message}`);
      else this.save(dir, session);
      return new DraftToolError(message, { correctable, ended: !correctable, details: details ?? null,
        correctionsUsed: session.corrections, correctionAllowance: session.maxCorrections });
    };
    const problem = schemaProblem(params, tool.parameters);
    if (problem) throw reject(`Use the declared ${name} schema: ${problem}`);
    let reply: { state: BackboneState; result: Obj; done: boolean };
    try {
      reply = backboneTool(await this.document(session), session.backbone, name, params, session.language);
    } catch (error) {
      if (error instanceof CorrectableToolInput) throw reject(error.message, error.details);
      // A non-correctable core rejection ends the task, as it does in the app.
      const message = error instanceof Error ? error.message : String(error);
      this.event(dir, { tool: name, accepted: false, correctable: false, error: message });
      this.end(dir, session, "failed", message);
      throw new DraftToolError(message, { correctable: false, ended: true });
    }
    session.backbone = reply.state;
    this.event(dir, { tool: name, accepted: true, done: reply.done });
    if (!reply.done) { this.save(dir, session); return reply.result; }
    const result = reply.result, outputs = this.write(dir, session, result);
    session.outputs = outputs;
    this.end(dir, session, result.status === "complete" ? "complete" : "incomplete");
    return { status: session.status, reviewStatus: result.reviewStatus ?? null, completionMeaning: result.completionMeaning ?? null,
      outputs, note: "Saved. The draft is provisional and unreviewed; the researcher judges and edits it against the source.",
      ...(result.status === "complete" ? { steps: result.steps.length, connections: result.connections.length,
        supportingMaterial: result.supportingMaterial.length } : { coverage: result.coverage }) };
  }

  private write(dir: string, session: DraftSession, result: Obj): Record<string, string> {
    const files = { json: path.join(dir, "backbone.json"), text: path.join(dir, "backbone.txt"),
      html: path.join(dir, "draft.html"), mermaid: path.join(dir, "draft.mmd") };
    writePrivate(files.json, JSON.stringify(result, null, 2) + "\n");
    writePrivate(files.text, backboneText(result, session.language));
    writePrivate(files.html, draftHtml(result, { language: session.language, sourceName: session.source.name,
      sourceSha256: session.source.sha256, generated: this.clock() }));
    writePrivate(files.mermaid, draftMermaid(result, session.language));
    return files;
  }
}

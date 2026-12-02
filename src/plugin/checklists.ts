/**
 * Reporting-guideline checklists on a work folder (core/checklists.ts). checklist_start opens a
 * guideline's checklist (or continues it) and returns its items; checklist_outline and
 * checklist_read deliver the source with task-local selectors; checklist_record saves one item as
 * found (with those selectors), not found or not applicable, any number of times; checklist_status
 * returns the summary. Files: checklists/<guideline>/session.json and report.md. No model is called.
 */
import fs from "node:fs";
import path from "node:path";
import { CHECKLIST_VERSION, GUIDELINES, STATUSES, checklistItems, recordItem } from "../core/checklists.ts";
import { readSourceGroup, readingDirectory, sourceReadingGroups, startSourceReading } from "../core/source-reading.ts";
import { progress, report, summary } from "./checklist-summary.ts";
import { SHOW, type Language } from "./present.ts";
import { DIR, LANGUAGE, ToolError, message, readJson, schemaProblem, writeJson, writePrivate, type Module, type Obj, type Tool } from "./common.ts";
import type { Workspace } from "./workspace.ts";
import { withStructure } from "./structure-summary.ts";

const object = (properties: Obj, required: string[]) => ({ type: "object", additionalProperties: false, required, properties });
const CHECKLIST = DIR("The checklist_dir returned by checklist_start.");
const ID = (description: string) => ({ type: "string", minLength: 1, maxLength: 120, description });
type Session = { version: string; guideline: string; language: Language; workDir: string; reading: Obj; records: Obj };

export class ChecklistModule implements Module {
  constructor(private readonly workspace: Workspace) {}

  tools(): Tool[] {
    return [{
      name: "checklist_start",
      description: "Open (or continue) a reporting-guideline checklist for the source: CONSORT 2025 (randomised trials), PRISMA 2020 "
        + "(systematic reviews), STROBE (observational studies), PRISMA-ScR (scoping reviews), COREQ (interviews and focus groups) or "
        + "SRQR (qualitative research), each followed by the declarations it lacks (ethics approval, consent, conflicts, funding, data, "
        + "registration). Returns checklist_dir and the items with what to look for.",
      inputSchema: object({ work_dir: DIR("The work_dir returned by open_source."),
        guideline: { type: "string", enum: Object.keys(GUIDELINES), description: "The guideline that fits the study design." },
        language: LANGUAGE }, ["work_dir", "guideline"]),
    }, {
      name: "checklist_outline",
      description: "The source's reading groups (IDs, titles, first and last block); after: null, then nextCursor.",
      inputSchema: object({ checklist_dir: CHECKLIST, after: { type: ["string", "null"], maxLength: 120 } }, ["checklist_dir", "after"]),
    }, {
      name: "checklist_read",
      description: "Read one reading group, or the group holding a block (from source_search), page by page: each passage comes "
        + "with a selectionId for checklist_record. after: null, then nextCursor.",
      inputSchema: object({ checklist_dir: CHECKLIST, group_id: ID("A reading group ID from checklist_outline."),
        block: ID("Or a block ID (seg-…): read the group that holds it."), after: { type: ["string", "null"], maxLength: 120 } }, ["checklist_dir"]),
    }, {
      name: "checklist_record",
      description: "Record one item: found (evidence: selection IDs from checklist_read, each optionally with an excerpt copied "
        + "from it; case, dash and quote forms may differ, and the source's own text is kept), not_found (note: where you looked) "
        + "or not_applicable (note: why). Recording an item again replaces it.",
      inputSchema: object({ checklist_dir: CHECKLIST, item: ID("The item ID, such as 12a or D2."),
        status: { type: "string", enum: [...STATUSES] },
        evidence: { type: "array", maxItems: 8, items: object({ selection: ID("A selectionId from checklist_read."),
          excerpt: { type: "string", minLength: 1, maxLength: 600, description: "Optional: the exact words within the selection." } }, ["selection"]) },
        note: { type: "string", minLength: 1, maxLength: 600 } }, ["checklist_dir", "item", "status"]),
    }, {
      name: "checklist_status",
      description: "Rewrite report.md and return the summary to show the user: counts by status and the items not found.",
      inputSchema: object({ checklist_dir: CHECKLIST, language: LANGUAGE }, ["checklist_dir"]),
    }];
  }

  key(args: Obj) {
    if (typeof args?.checklist_dir === "string") return this.workspace.resolve(args.checklist_dir);
    if (typeof args?.work_dir === "string" && typeof args?.guideline === "string") return path.join(this.workspace.resolve(args.work_dir), "checklists", args.guideline);
    return null;
  }

  async call(name: string, args: Obj): Promise<Obj> {
    const tool = this.tools().find(t => t.name === name);
    if (!tool) throw new ToolError(`Unknown tool ${name}`);
    const problem = schemaProblem(args ?? {}, tool.inputSchema);
    if (problem) throw new ToolError(problem);
    try {
      if (name === "checklist_start") return await this.start(args);
      const dir = this.workspace.resolve(args.checklist_dir), file = path.join(dir, "session.json");
      if (!fs.existsSync(file)) throw new ToolError("No checklist in this folder; call checklist_start first");
      const session: Session = readJson(file);
      const { document, source } = await this.workspace.load(session.workDir);
      const guideline = GUIDELINES[session.guideline];
      const save = () => {
        writeJson(file, session);
        writePrivate(path.join(dir, "report.md"), report(guideline, session.records, session.language, source.name));
      };
      if (name === "checklist_outline") return readingDirectory(document, args.after);
      if (name === "checklist_read") {
        let groupId = args.group_id;
        if (!groupId && args.block) groupId = sourceReadingGroups(document).find(g => g.spans.some(s => s.blockId === args.block))?.id;
        if (!groupId) throw new ToolError(args.block ? `No reading group holds ${args.block} (it may be page furniture)` : "Give group_id or block");
        const read = readSourceGroup(document, session.reading as any, { groupId, after: args.after ?? null });
        session.reading = read.state;
        writeJson(file, session);
        return read.result;
      }
      if (name === "checklist_record") {
        const record = recordItem(document, session.reading as any, guideline, session.records[args.item], args);
        session.records[record.item] = record;
        save();
        return { recorded: record, progress: progress(guideline, session.records) };
      }
      if (args.language) session.language = args.language;
      save();
      const reportPath = path.join(dir, "report.md");
      return { ...progress(guideline, session.records), summary: withStructure(summary(guideline, session.records, session.language, reportPath), document, session.language), show: SHOW, report: reportPath };
    } catch (error) {
      throw error instanceof ToolError ? error : new ToolError(message(error));
    }
  }

  private async start(args: Obj): Promise<Obj> {
    const { dir: workDir, document, source } = await this.workspace.load(args.work_dir);
    const guideline = GUIDELINES[args.guideline], dir = path.join(workDir, "checklists", guideline.id), file = path.join(dir, "session.json");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    let session: Session | null = fs.existsSync(file) ? readJson(file) : null;
    if (session && (session.version !== CHECKLIST_VERSION || session.reading?.sourceHash !== document.sha256)) session = null;
    session ??= { version: CHECKLIST_VERSION, guideline: guideline.id, language: args.language ?? "en", workDir,
      reading: startSourceReading(document, `checklist-${guideline.id}`), records: {} };
    if (args.language) session.language = args.language;
    writeJson(file, session);
    writePrivate(path.join(dir, "report.md"), report(guideline, session.records, session.language, source.name));
    return { checklist_dir: dir, guideline: { id: guideline.id, title: guideline.title, scope: guideline.scope, citation: guideline.citation, url: guideline.url },
      items: checklistItems(guideline), progress: progress(guideline, session.records),
      next: "For each item, find where the source reports it (checklist_outline and checklist_read, or source_search then checklist_read "
        + "with block), and record it with checklist_record. Then call checklist_status and show its summary as written." };
  }
}

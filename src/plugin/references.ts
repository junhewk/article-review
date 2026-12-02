/**
 * Reference checks on a work folder: the bibliography parsed from the source, local format and
 * consistency checks, and bibliographic-record lookups (Crossref or OpenAlex) from the exact URL the
 * kernel builds from the saved entry. A lookup can be repeated. Records are not proof of a cited
 * source's content or of citation support; a missing record is not proof of fabrication.
 * references_check returns a short summary for the conversation; report.md has every entry.
 */
import fs from "node:fs";
import path from "node:path";
import { citationChecks } from "../core/citation-checks.ts";
import { referenceChooseIdentity, referenceLookupFetch, referenceLookupPrepare, referenceStart } from "../core/reference-review.ts";
import { DIR, LANGUAGE, ToolError, message, readJson, schemaProblem, writeJson, writePrivate, type Module, type Obj, type Tool } from "./common.ts";
import { withStructure } from "./structure-summary.ts";
import { SHOW, type Language } from "./present.ts";
import { markdown, summary } from "./reference-summary.ts";
import type { Workspace } from "./workspace.ts";

const object = (properties: Obj, required: string[]) => ({ type: "object", additionalProperties: false, required, properties });
const WORK = DIR("The work_dir returned by open_source.");
const REFERENCE = { type: "string", minLength: 1, maxLength: 80, description: "A referenceId from references_check, such as ref-0003." };

export class ReferencesModule implements Module {
  constructor(private readonly workspace: Workspace) {}

  tools(): Tool[] {
    return [{
      name: "references_check",
      description: "Parse the source's bibliography and report local format and consistency checks (numbering, links between "
        + "citations and entries, duplicates, DOI syntax) and, for each entry, what earlier lookups found. Makes no network request. "
        + "Writes references/report.md and report.json and returns a short summary to show the user.",
      inputSchema: object({ work_dir: WORK, language: LANGUAGE }, ["work_dir"]),
    }, {
      name: "references_lookup",
      description: "Look up one bibliography entry's record at Crossref or OpenAlex, from a URL built from the saved entry "
        + "(its DOI first, or its text with search_mode bibliography). One HTTPS request; calling again repeats it. "
        + "Returns the candidates and how their title, DOI, authors and year compare with the entry.",
      inputSchema: object({ work_dir: WORK, reference_id: REFERENCE,
        provider: { type: "string", enum: ["crossref", "openalex"], description: "Default crossref." },
        search_mode: { type: "string", enum: ["doi_first", "bibliography"], description: "Default doi_first." } }, ["work_dir", "reference_id"]),
    }, {
      name: "references_choose_identity",
      description: "Record which looked-up candidate is the work the entry cites, with the reason. Used by the citation-content check.",
      inputSchema: object({ work_dir: WORK, reference_id: REFERENCE,
        lookup_id: { type: "string", minLength: 1, maxLength: 80 }, candidate_key: { type: "string", minLength: 1, maxLength: 400 },
        reason: { type: "string", minLength: 1, maxLength: 4000 } }, ["work_dir", "reference_id", "lookup_id", "candidate_key", "reason"]),
    }];
  }

  key(args: Obj) { return typeof args?.work_dir === "string" ? this.workspace.resolve(args.work_dir) + "#references" : null; }

  async call(name: string, args: Obj): Promise<Obj> {
    const tool = this.tools().find(t => t.name === name);
    if (!tool) throw new ToolError(`Unknown tool ${name}`);
    const problem = schemaProblem(args ?? {}, tool.inputSchema);
    if (problem) throw new ToolError(problem);
    const { dir: workDir, document, source } = await this.workspace.load(args.work_dir);
    const dir = path.join(workDir, "references"), file = path.join(dir, "state.json");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    let state: Obj, archived: string | null = null;
    try {
      const fresh = referenceStart(document);
      state = fs.existsSync(file) ? readJson(file) : fresh;
      // A corrected structure can change the bibliography: the earlier check and its lookups are kept beside a new one.
      const entries = (s: Obj) => JSON.stringify((s.entries ?? []).map((e: Obj) => [e.reference_id, e.key, e.text]));
      if (state !== fresh && entries(state) !== entries(fresh)) {
        for (let n = 1; ; n++) if (!fs.existsSync(archived = `${dir}-previous-${n}`)) break;
        fs.renameSync(dir, archived!);
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        if (fs.existsSync(path.join(archived!, "meta.json"))) fs.copyFileSync(path.join(archived!, "meta.json"), path.join(dir, "meta.json"));
        state = fresh;
      }
    }
    catch (error) { throw new ToolError(message(error)); }
    const save = (next: Obj) => { state = next; writeJson(file, next); };
    // The report's language: set by references_check, kept for the other tools.
    const settings = path.join(dir, "meta.json");
    const language: Language = args.language ?? (fs.existsSync(settings) ? readJson(settings).language : null) ?? "en";
    if (args.language) writeJson(settings, { language });
    try {
      if (name === "references_lookup") {
        const prepared = referenceLookupPrepare(document, state, args.reference_id, args.provider ?? "crossref", args.search_mode ?? "doi_first");
        const lookup = prepared.lookups.at(-1);
        save(await referenceLookupFetch(document, prepared, lookup.id, lookup.url));
      } else if (name === "references_choose_identity") {
        save(referenceChooseIdentity(document, state, args.reference_id, args.lookup_id, args.candidate_key, args.reason));
      } else if (!fs.existsSync(file)) save(state);
      if (!fs.existsSync(file)) save(state);
    } catch (error) {
      throw new ToolError(message(error));
    }
    const report = citationChecks(document, state);
    writeJson(path.join(dir, "report.json"), report);
    writePrivate(path.join(dir, "report.md"), markdown(report, source.name, language));
    const outputs: Obj = { markdown: path.join(dir, "report.md"), json: path.join(dir, "report.json") };
    if (name === "references_lookup") {
      const lookup = state.lookups.at(-1), entry = report.basic.entries.find((e: Obj) => e.referenceId === args.reference_id);
      return { lookup: { id: lookup.id, provider: lookup.provider, url: lookup.url, status: lookup.status, error: lookup.error ?? null },
        entryStatus: entry?.status ?? null, candidates: entry?.candidates.filter((c: Obj) => c.lookupId === lookup.id) ?? [], outputs };
    }
    if (name === "references_choose_identity") return { recorded: true, referenceId: args.reference_id, outputs };
    if (archived) outputs.archived_previous = archived;
    return { referenceCount: report.mechanical.referenceCount, citationStyle: report.mechanical.citationStyle,
      parseConfidence: report.mechanical.parseConfidence, issues: report.mechanical.issues, warnings: report.mechanical.warnings,
      entries: report.basic.entries.map((e: Obj) => ({ referenceId: e.referenceId, status: e.status, text: e.text,
        ...(e.boundaryUnverified ? { boundaryUnverified: true } : {}) })),
      limits: [...report.mechanical.limits, ...report.basic.limits],
      summary: withStructure(summary(report, language, outputs.markdown), document, language), show: SHOW, outputs };
  }
}

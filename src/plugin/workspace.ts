/**
 * Opening a source: every format the kernels read (PDF, DOCX, XLSX, Markdown, text) plus the
 * DOC, HWP and HWPX readers, and the work folder beside the source that every module shares.
 * The folder holds source.json (path, hash, format); a changed source is detected on every call.
 * It also holds the source's structure (core/document-structure.ts): structure.json keeps the
 * agent's corrections, structure.md shows every block's part, and every module reads the
 * corrected structure through load().
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDocument, openParsedDocument, type Document } from "../core/findings.ts";
import { SECTIONS, STRUCTURE_VERSION, correctionProblem, documentStructure, type Correction } from "../core/document-structure.ts";
import { SUPPORTED_EXTENSIONS } from "../core/parsers.ts";
import { docPlugin } from "../document-plugins/doc.ts";
import { hwpPlugin } from "../document-plugins/hwp.ts";
import { hwpxPlugin } from "../document-plugins/hwpx.ts";
import type { DocumentPlugin } from "../document-plugins/common.ts";
import { DIR, LANGUAGE, ToolError, message, now, readJson, schemaProblem, writeJson, writePrivate, type Module, type Obj, type Tool } from "./common.ts";
import { SHOW, type Language } from "./present.ts";
import { markdown, summary } from "./structure-summary.ts";

const READERS: Record<string, DocumentPlugin> = { ".doc": docPlugin, ".hwp": hwpPlugin, ".hwpx": hwpxPlugin };
export const SOURCE_EXTENSIONS = [...SUPPORTED_EXTENSIONS, ...Object.keys(READERS)].sort();
const SOURCE = "source.json";
const STRUCTURE = "structure.json";
const STRUCTURE_FILE = "structure.md";
const SUFFIX = ".articlereviewer";
type StructureRecord = { version: string; sha256: string; corrections: Correction[] };

/** Parse a source file with the reader its extension names. */
export async function openSource(file: string): Promise<Document> {
  const extension = path.extname(file).toLowerCase(), reader = READERS[extension];
  if (!reader && !SUPPORTED_EXTENSIONS.has(extension))
    throw new ToolError(`Unsupported source format; use one of ${SOURCE_EXTENSIONS.join(", ")}`);
  try {
    if (!reader) return await openDocument(file);
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "articlereviewer-"));
    try {
      const parsed = await reader.parse(file, { scratch });
      return openParsedDocument(file, parsed.format, parsed.blocks, parsed.warnings, parsed.parser, parsed.pageCount ?? null);
    } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
  } catch (error) {
    throw error instanceof ToolError ? error : new ToolError(message(error));
  }
}

export type SourceRecord = { path: string; name: string; sha256: string; format: string; pages: number | null;
  blocks: number; warnings: string[]; opened: string };

export class Workspace implements Module {
  private documents = new Map<string, Document>();
  constructor(private readonly options: { cwd?: string; clock?: () => string } = {}) {}

  clock() { return this.options.clock?.() ?? now(); }
  resolve(dir: string) { return path.resolve(this.options.cwd ?? process.cwd(), dir); }

  tools(): Tool[] {
    return [{
      name: "open_source",
      description: "Open a local source file (PDF, DOCX, XLSX, Markdown, text, DOC, HWP or HWPX) and return its work folder, "
        + "which every other tool takes, and a summary of the structure found (headings, abstract, notes, bibliography, page "
        + "furniture) to show the user. The folder sits beside the source; opening the same unchanged file again reuses it. "
        + "If the file changed, the old folder is kept under a new name and a fresh one is made. Nothing is sent anywhere.",
      inputSchema: { type: "object", additionalProperties: false, required: ["path"], properties: {
        path: DIR("Absolute path to the source file."),
        language: LANGUAGE,
      } },
    }, {
      name: "source_structure",
      description: "Show or correct the source's structure, which every module reads: where the abstract, body, notes and "
        + "bibliography are, which blocks are headings, and what is left out (page furniture). structure.md lists every block "
        + "with its ID. Each correction sets a section, the heading mark, or both on a range of blocks (from–to, in reading "
        + "order) and is applied after detection, in order; reset drops earlier corrections. A section or methodology review "
        + "begun before a correction is kept and a new one starts at its next section_start or methodology_start.",
      inputSchema: { type: "object", additionalProperties: false, required: ["work_dir"], properties: {
        work_dir: DIR("The work_dir returned by open_source."),
        corrections: { type: "array", maxItems: 200, items: { type: "object", additionalProperties: false, required: ["from"], properties: {
          from: { type: "string", minLength: 1, maxLength: 40, description: "First block ID (seg-…)." },
          to: { type: "string", minLength: 1, maxLength: 40, description: "Last block ID; the same block when omitted." },
          section: { type: "string", enum: [...SECTIONS], description: "abstract, body, notes, references, or excluded (not read by any module)." },
          heading: { type: "boolean", description: "Mark the blocks as headings (true) or not (false)." },
        } } },
        reset: { type: "boolean", description: "Drop earlier corrections before applying these." },
        language: LANGUAGE,
      } },
    }];
  }

  async call(name: string, args: Obj): Promise<Obj> {
    const tool = this.tools().find(t => t.name === name);
    if (!tool) throw new ToolError(`Unknown tool ${name}`);
    const problem = schemaProblem(args ?? {}, tool.inputSchema);
    if (problem) throw new ToolError(problem);
    if (name === "source_structure") return this.correct(args);
    const language: Language = args.language ?? "ko";
    const document = await openSource(this.resolve(args.path));
    if (!document.segments.length) throw new ToolError("The source has no readable text", { warnings: document.warnings });
    const dir = path.join(path.dirname(document.path), path.basename(document.path) + SUFFIX);
    let archived: string | null = null;
    if (fs.existsSync(dir)) {
      const previous = this.record(dir, false);
      if (previous?.sha256 === document.sha256) {
        this.documents.set(dir, this.structured(dir, document));
        return this.summary(dir, previous, null, language);
      }
      archived = `${dir}-${(previous?.sha256 ?? "unknown").slice(0, 8)}`;
      for (let n = 2; fs.existsSync(archived); n++) archived = `${dir}-${(previous?.sha256 ?? "unknown").slice(0, 8)}-${n}`;
      fs.renameSync(dir, archived);
    }
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const source: SourceRecord = { path: document.path, name: path.basename(document.path), sha256: document.sha256,
      format: document.format, pages: document.page_count, blocks: document.segments.length, warnings: document.warnings, opened: this.clock() };
    writeJson(path.join(dir, SOURCE), source);
    this.documents.set(dir, this.structured(dir, document));
    return this.summary(dir, source, archived, language);
  }

  private summary(dir: string, source: SourceRecord, archived: string | null, language: Language): Obj {
    const document = this.documents.get(dir)!, file = path.join(dir, STRUCTURE_FILE);
    writePrivate(file, markdown(document.structure!, document, source.name, language));
    return { work_dir: dir, source, ...(archived ? { archived_previous: archived } : {}),
      summary: summary(document.structure!, document, source, language, file), show: SHOW, structure: file,
      next: "Show the summary. If the structure is wrong (a heading missed, the bibliography or notes misplaced), correct it with "
        + "source_structure, using the block IDs in structure.md. Then pass work_dir to a module: draft_start (argument draft), "
        + "section_start or methodology_start (passage review), or the reference tools." };
  }

  /** The document with its structure: detected, then the work folder's corrections applied. */
  private structured(dir: string, document: Document): Document {
    return { ...document, structure: documentStructure(document, this.corrections(dir, document)) };
  }
  private corrections(dir: string, document: Document): Correction[] {
    const file = path.join(dir, STRUCTURE);
    if (!fs.existsSync(file)) return [];
    const record: StructureRecord = readJson(file);
    return record.sha256 === document.sha256 && !correctionProblem(document, record.corrections) ? record.corrections : [];
  }

  private async correct(args: Obj): Promise<Obj> {
    const { dir, source, document } = await this.load(args.work_dir);
    const added: Correction[] = (args.corrections ?? []).map((c: Obj) => ({ from: c.from, to: c.to ?? c.from,
      ...(c.section !== undefined ? { section: c.section } : {}), ...(c.heading !== undefined ? { heading: c.heading } : {}) }));
    const corrections = [...(args.reset ? [] : this.corrections(dir, document)), ...added];
    const problem = correctionProblem(document, corrections);
    if (problem) throw new ToolError(problem);
    if (added.length || args.reset) writeJson(path.join(dir, STRUCTURE), { version: STRUCTURE_VERSION, sha256: document.sha256, corrections });
    this.documents.set(dir, this.structured(dir, document));
    return this.summary(dir, source, null, args.language ?? "ko");
  }

  private record(dir: string, required = true): SourceRecord | null {
    const file = path.join(dir, SOURCE);
    if (!fs.existsSync(file)) {
      if (required) throw new ToolError("No articlereviewer work folder here; call open_source first");
      return null;
    }
    return readJson(file);
  }

  /** The work folder's source: parsed once, then checked by hash on every call; a changed file is reported. */
  async load(workDir: string): Promise<{ dir: string; source: SourceRecord; document: Document }> {
    const dir = this.resolve(workDir), source = this.record(dir)!;
    if (!fs.existsSync(source.path)) throw new ToolError("The source file is no longer where it was opened", { path: source.path });
    const changed = () => new ToolError("The source file changed after open_source; call open_source again (the earlier work folder is kept under a new name)");
    if (createHash("sha256").update(fs.readFileSync(source.path)).digest("hex") !== source.sha256) throw changed();
    let document = this.documents.get(dir);
    if (!document || document.sha256 !== source.sha256) {
      document = await openSource(source.path);
      if (document.sha256 !== source.sha256) throw changed();
      document = this.structured(dir, document);
      this.documents.set(dir, document);
    }
    return { dir, source, document };
  }
}

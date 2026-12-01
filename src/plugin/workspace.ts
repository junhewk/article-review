/**
 * Opening a source: every format the kernels read (PDF, DOCX, XLSX, Markdown, text) plus the
 * DOC, HWP and HWPX readers, and the work folder beside the source that every module shares.
 * The folder holds source.json (path, hash, format); a changed source is detected on every call.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDocument, openParsedDocument, type Document } from "../core/findings.ts";
import { SUPPORTED_EXTENSIONS } from "../core/parsers.ts";
import { docPlugin } from "../document-plugins/doc.ts";
import { hwpPlugin } from "../document-plugins/hwp.ts";
import { hwpxPlugin } from "../document-plugins/hwpx.ts";
import type { DocumentPlugin } from "../document-plugins/common.ts";
import { DIR, ToolError, message, now, readJson, schemaProblem, writeJson, type Module, type Obj, type Tool } from "./common.ts";

const READERS: Record<string, DocumentPlugin> = { ".doc": docPlugin, ".hwp": hwpPlugin, ".hwpx": hwpxPlugin };
export const SOURCE_EXTENSIONS = [...SUPPORTED_EXTENSIONS, ...Object.keys(READERS)].sort();
const SOURCE = "source.json";
const SUFFIX = ".articlereviewer";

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
        + "which every other tool takes. The folder sits beside the source; opening the same unchanged file again reuses it. "
        + "If the file changed, the old folder is kept under a new name and a fresh one is made. Nothing is sent anywhere.",
      inputSchema: { type: "object", additionalProperties: false, required: ["path"], properties: {
        path: DIR("Absolute path to the source file."),
      } },
    }];
  }

  async call(name: string, args: Obj): Promise<Obj> {
    if (name !== "open_source") throw new ToolError(`Unknown tool ${name}`);
    const problem = schemaProblem(args ?? {}, this.tools()[0].inputSchema);
    if (problem) throw new ToolError(problem);
    const document = await openSource(this.resolve(args.path));
    if (!document.segments.length) throw new ToolError("The source has no readable text", { warnings: document.warnings });
    const dir = path.join(path.dirname(document.path), path.basename(document.path) + SUFFIX);
    let archived: string | null = null;
    if (fs.existsSync(dir)) {
      const previous = this.record(dir, false);
      if (previous?.sha256 === document.sha256) {
        this.documents.set(dir, document);
        return this.summary(dir, previous, null);
      }
      archived = `${dir}-${(previous?.sha256 ?? "unknown").slice(0, 8)}`;
      for (let n = 2; fs.existsSync(archived); n++) archived = `${dir}-${(previous?.sha256 ?? "unknown").slice(0, 8)}-${n}`;
      fs.renameSync(dir, archived);
    }
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const source: SourceRecord = { path: document.path, name: path.basename(document.path), sha256: document.sha256,
      format: document.format, pages: document.page_count, blocks: document.segments.length, warnings: document.warnings, opened: this.clock() };
    writeJson(path.join(dir, SOURCE), source);
    this.documents.set(dir, document);
    return this.summary(dir, source, archived);
  }

  private summary(dir: string, source: SourceRecord, archived: string | null): Obj {
    return { work_dir: dir, source, ...(archived ? { archived_previous: archived } : {}),
      next: "Pass work_dir to a module: draft_start (argument draft), section_start or methodology_start (passage review), "
        + "or the reference tools." };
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
      this.documents.set(dir, document);
    }
    return { dir, source, document };
  }
}

/**
 * core/src/crp_core/findings.py: opening a manuscript, parsed by the core, by a host plugin, or
 * from the copy a workspace stored. Its blocks are the only text the model's quotes are checked
 * against, and its hash is of the original file.
 */
import fs from "node:fs";
import path from "node:path";
import { ReviewError } from "./errors.ts";
import { sha256File } from "./io.ts";
import { parseDocument, type Segment } from "./parsers.ts";
import { cpLength, strip } from "./compat/text.ts";
import { foldTypography } from "./typography.ts";
import type { Structure } from "./document-structure.ts";

export type Document = { source_id: "manuscript"; path: string; sha256: string; format: string; parser?: string;
  page_count: number | null; warnings: string[]; segments: Segment[]; structure?: Structure };

/** Path.expanduser().resolve(): symlinks followed where the path exists. */
function resolved(p: string): string {
  const home = process.env.HOME;
  const expanded = home && (p === "~" || p.startsWith("~/")) ? path.join(home, p.slice(1)) : p;
  try { return fs.realpathSync(expanded); } catch { return path.resolve(expanded); }
}

function aFile(p: string): string {
  const r = resolved(p);
  if (!fs.existsSync(r) || !fs.statSync(r).isFile()) throw new ReviewError(`input is not a file: ${r}`);
  return r;
}

export async function openDocument(p: string): Promise<Document> {
  const r = aFile(p), parsed = await parseDocument(r);
  return { source_id: "manuscript", path: r, sha256: sha256File(r), format: parsed.format, page_count: parsed.page_count,
    warnings: parsed.warnings, segments: parsed.segments };
}

/** Formats a host parses itself (the app's plugins); native formats stay with parseDocument. */
export const HOST_PARSED_FORMATS: Record<string, string> = { ".hwp": "hwp", ".hwpx": "hwpx", ".doc": "doc" };
export const HOST_BLOCK_KINDS = new Set(["heading", "paragraph", "table_row", "footnote", "endnote"]);
export const MAX_HOST_BLOCKS = 50_000;
export const MAX_HOST_TEXT = 40 * 1024 * 1024;
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const exactKeys = (v: unknown, keys: string[]) => !!v && typeof v === "object" && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const goodWarnings = (w: unknown): w is string[] => Array.isArray(w) && w.every(x => typeof x === "string" && x.length > 0);

export function openParsedDocument(p: string, format: unknown, blocks: unknown, warnings: unknown, parser: unknown, pageCount: unknown = null): Document {
  const r = aFile(p), suffix = path.extname(r).toLowerCase(), expected = HOST_PARSED_FORMATS[suffix];
  if (expected === undefined || format !== expected) throw new ReviewError(`${suffix || "(none)"} is not a host-parsed format`);
  if (typeof parser !== "string" || !/^[a-z0-9-]+@[0-9]+$/.test(parser)) throw new ReviewError("parser must be named as name@version");
  if (!Array.isArray(blocks) || !blocks.length || blocks.length > MAX_HOST_BLOCKS) throw new ReviewError("a parsed document needs between 1 and 50000 blocks");
  if (!goodWarnings(warnings)) throw new ReviewError("parser warnings must be non-empty strings");
  if (pageCount !== null && (!isInt(pageCount) || pageCount < 1)) throw new ReviewError("page_count must be a positive integer");
  const segments: Segment[] = [];
  let total = 0;
  blocks.forEach((block, i) => {
    const index = i + 1;
    if (!exactKeys(block, ["locator", "kind", "text"])) throw new ReviewError(`block ${index} must have exactly locator, kind and text`);
    const { locator, kind, text } = block as Record<string, unknown>;
    if (typeof kind !== "string" || !HOST_BLOCK_KINDS.has(kind)) throw new ReviewError(`block ${index} has an unsupported kind`);
    if (!(typeof locator === "string" && cpLength(locator) > 0 && cpLength(locator) <= 300)) throw new ReviewError(`block ${index} needs a locator of at most 300 characters`);
    if (!(typeof text === "string" && strip(text) && text === strip(text))) throw new ReviewError(`block ${index} needs trimmed, non-empty text`);
    total += cpLength(text);
    if (total > MAX_HOST_TEXT) throw new ReviewError("parsed document text is too large");
    // HWP, HWPX and DOC fold typography as a PDF and DOCX do (typography.ts); a block of only
    // no-break spaces was refused above, as strip removes them.
    segments.push({ segment_id: `seg-${String(index).padStart(5, "0")}`, locator, kind, text: strip(foldTypography(text)) });
  });
  return { source_id: "manuscript", path: r, sha256: sha256File(r), format: expected, parser, page_count: pageCount as number | null,
    warnings: [...warnings], segments };
}

export const STORED_VERSION = "source-1";
export const STORED_BLOCK_KINDS = new Set([...HOST_BLOCK_KINDS, "page_block", "page_furniture", "table", "spreadsheet_row"]);
export const STORED_FORMATS = new Set(["pdf", "docx", "xlsx", "markdown", "text", ...Object.values(HOST_PARSED_FORMATS)]);

/** A manuscript reopened from the blocks its workspace stored when it was first opened. */
export function openStoredDocument(p: string, stored: any): Document {
  const r = aFile(p);
  if (!stored || typeof stored !== "object" || Array.isArray(stored) || stored.version !== STORED_VERSION) throw new ReviewError("the workspace's stored source is not a source-1 record");
  const sha256 = sha256File(r);
  if (stored.sha256 !== sha256) throw new ReviewError("the workspace's stored source belongs to another file");
  const { format, parser, warnings, page_count: pageCount = null, blocks } = stored;
  if (!STORED_FORMATS.has(format) || !(typeof parser === "string" && cpLength(parser) > 0 && cpLength(parser) <= 64)) throw new ReviewError("the workspace's stored source names no known format and parser");
  if (!goodWarnings(warnings)) throw new ReviewError("the workspace's stored parser warnings must be non-empty strings");
  if (pageCount !== null && (!isInt(pageCount) || pageCount < 1)) throw new ReviewError("the workspace's stored page count must be a positive integer");
  // A parse can yield no blocks (a text file without paragraphs); the stored copy keeps that.
  if (!Array.isArray(blocks) || blocks.length > MAX_HOST_BLOCKS) throw new ReviewError("the workspace's stored source holds at most 50000 blocks");
  const segments: Segment[] = [], seen = new Set<string>();
  let total = 0;
  blocks.forEach((block: unknown, i: number) => {
    const index = i + 1;
    if (!exactKeys(block, ["block_id", "locator", "kind", "text"])) throw new ReviewError(`stored block ${index} must have block_id, locator, kind and text`);
    const { block_id: id, locator, kind, text } = block as Record<string, unknown>;
    if (!(typeof id === "string" && /^seg-[0-9]{5,}$/.test(id))) throw new ReviewError(`stored block ${index} has a malformed id`);
    if (seen.has(id)) throw new ReviewError(`stored block ${index} repeats the id ${id}`);
    if (typeof kind !== "string" || !STORED_BLOCK_KINDS.has(kind)) throw new ReviewError(`stored block ${index} has an unsupported kind`);
    if (!(typeof locator === "string" && cpLength(locator) > 0 && cpLength(locator) <= 300)) throw new ReviewError(`stored block ${index} needs a locator of at most 300 characters`);
    if (!(typeof text === "string" && strip(text))) throw new ReviewError(`stored block ${index} has no text`);
    total += cpLength(text);
    if (total > MAX_HOST_TEXT) throw new ReviewError("the workspace's stored source text is too large");
    seen.add(id);
    segments.push({ segment_id: id, locator, kind, text });
  });
  return { source_id: "manuscript", path: r, sha256, format, parser, page_count: pageCount, warnings: [...warnings], segments };
}

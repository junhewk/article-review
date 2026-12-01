/** HWPX (OWPML, KS X 6101): ZIP + XML sections read in spine order, without conversion. */
import fs from "node:fs";
import { unzipSync } from "fflate";
import { XMLParser } from "fast-xml-parser";
import { type DocumentPlugin, DocumentPluginError, type ParsedBlock, finish } from "./common.ts";
import { messages } from "../i18n.ts";

// Messages the reviewer reads; they follow the request's interface language.
const say = messages({
  archive: (label: string, detail: string) => `${label} 압축 구조를 읽을 수 없습니다: ${detail}`,
}, {
  archive: (label: string, detail: string) => `Cannot read the ${label} archive structure: ${detail}`,
});

const MAX_UNCOMPRESSED = 200 * 1024 * 1024; // Same cap as creview's _safe_office_members.
type XNode = Record<string, any>;

/** Unzip with creview's archive rules: bounded total size, no absolute or parent paths. */
export function safeUnzip(bytes: Uint8Array, label: string): Record<string, Uint8Array> {
  let total = 0;
  try {
    return unzipSync(bytes, { filter(file) {
      total += file.originalSize;
      if (total > MAX_UNCOMPRESSED) throw new DocumentPluginError(`${label} expands beyond the 200 MB safety limit`);
      if (file.name.startsWith("/") || file.name.split(/[\\/]/).includes("..")) throw new DocumentPluginError(`${label} contains an unsafe archive path`);
      return true;
    } });
  } catch (e) {
    if (e instanceof DocumentPluginError) throw e;
    throw new DocumentPluginError(say().archive(label, e instanceof Error ? e.message : String(e)));
  }
}

const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "", removeNSPrefix: true,
  parseTagValue: false, parseAttributeValue: false, trimValues: false, processEntities: true });

/** Parse one package part; DTDs are refused outright so no entity can expand. */
export function xml(files: Record<string, Uint8Array>, name: string, label: string): XNode[] {
  const raw = files[name];
  if (!raw) throw new DocumentPluginError(`${label} has no ${name}`);
  const text = new TextDecoder("utf-8", { fatal: false }).decode(raw);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new DocumentPluginError(`${label} ${name} declares a DTD, which is not accepted`);
  try { return parser.parse(text); } catch (e) { throw new DocumentPluginError(`${label} XML (${name}) is invalid: ${e instanceof Error ? e.message : e}`); }
}

export const tag = (n: XNode) => Object.keys(n).find(k => k !== ":@") ?? "";
export const kids = (n: XNode): XNode[] => Array.isArray(n[tag(n)]) ? n[tag(n)] : [];
export const attrs = (n: XNode): Record<string, string> => n[":@"] ?? {};
export function* find(nodes: XNode[], name: string): Generator<XNode> {
  for (const n of nodes) { if (tag(n) === name) yield n; else yield* find(kids(n), name); }
}

const inline: Record<string, string> = { tab: "\t", lineBreak: "\n", nbSpace: " ", fwSpace: " ", hyphen: "-" };
const headingStyle = /^(개요|outline|heading|제목|title)/i;

/** Section part names in reading order: content.hpf spine, else numeric section order. */
function sectionOrder(files: Record<string, Uint8Array>): string[] {
  const hpf = Object.keys(files).find(n => /(^|\/)content\.hpf$/i.test(n));
  if (hpf) {
    const doc = xml(files, hpf, "HWPX");
    const items = new Map([...find(doc, "item")].map(i => [attrs(i).id, attrs(i).href]));
    const spine = [...find(doc, "itemref")].map(r => items.get(attrs(r).idref)).filter((h): h is string => !!h && /section\d+\.xml$/i.test(h));
    const resolved = spine.map(h => files[h] ? h : `Contents/${h.replace(/^.*\//, "")}`).filter(h => files[h]);
    if (resolved.length) return resolved;
  }
  return Object.keys(files).filter(n => /^Contents\/section\d+\.xml$/i.test(n))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/i)![1]) - Number(b.match(/(\d+)\.xml$/i)![1]));
}

/** Style and paragraph-shape IDs that mark outline headings, from Contents/header.xml. */
function headingIds(files: Record<string, Uint8Array>) {
  const styles = new Set<string>(), shapes = new Set<string>();
  if (!files["Contents/header.xml"]) return { styles, shapes };
  const doc = xml(files, "Contents/header.xml", "HWPX");
  for (const s of find(doc, "style")) if (headingStyle.test(attrs(s).name ?? "") || headingStyle.test(attrs(s).engName ?? "")) styles.add(attrs(s).id);
  for (const p of find(doc, "paraPr")) if ([...find(kids(p), "heading")].some(h => attrs(h).type === "OUTLINE")) shapes.add(attrs(p).id);
  return { styles, shapes };
}

export const hwpxPlugin: DocumentPlugin = {
  id: "hwpx", version: 2, extensions: [".hwpx"], label: "HWPX",
  async parse(file) {
    const files = safeUnzip(fs.readFileSync(file), "HWPX");
    const mimetype = files.mimetype ? new TextDecoder().decode(files.mimetype).trim() : "";
    if (mimetype && mimetype !== "application/hwp+zip") throw new DocumentPluginError("HWPX mimetype is not application/hwp+zip");
    const sections = sectionOrder(files);
    if (!sections.length) throw new DocumentPluginError("HWPX has no body sections (Contents/section*.xml)");
    const heads = headingIds(files);
    const blocks: ParsedBlock[] = [], warnings: string[] = [];
    let heading = "Document", paragraph = 0, table = 0, note = 0;

    // A paragraph's own text excludes nested lists (cells, notes, text boxes), which become their own blocks after it.
    // A note leaves its reference, [^n], where it stands; n is its number, given in reading order.
    const labels = new Map<XNode, number>();
    const text = (nodes: XNode[], nested: (n: XNode) => void): string => nodes.map(n => {
      const t = tag(n);
      if (t === "#text") return String(n["#text"]);
      if (t in inline) return inline[t];
      if (t === "footNote" || t === "endNote") { labels.set(n, ++note); nested(n); return `[^${note}]`; }
      // A field's parameters (a bookmark's Prop, a hyperlink's Command) are settings, not text: a
      // heading's bookmark put its "1" before the heading ("1References").
      if (t === "parameters") return "";
      if (["tbl", "subList"].includes(t)) { nested(n); return ""; }
      if (["pic", "ole", "equation", "chart"].includes(t)) warnings.push(`HWPX contains embedded ${t === "equation" ? "equations" : "objects"} that require human inspection`);
      return text(kids(n), nested);
    }).join("");
    // Cells and notes keep their own text; tables or notes nested inside them follow as their own blocks.
    const listText = (n: XNode, nested: XNode[]) => [...find(kids(n), "p")].map(p => text(kids(p), x => nested.push(x))).join("\n");
    const emit = (n: XNode) => {
      const t = tag(n), nested: XNode[] = [];
      if (t === "tbl") {
        const id = ++table;
        kids(n).filter(r => tag(r) === "tr").forEach((r, i) => {
          const row = kids(r).filter(c => tag(c) === "tc").map(c => listText(c, nested).trim()).filter(Boolean).join(" | ");
          if (row) blocks.push({ locator: `table:${id}/row:${i + 1}`, kind: "table_row", text: row });
        });
      } else if (t === "footNote" || t === "endNote") {
        const kind = t === "footNote" ? "footnote" : "endnote", body = listText(n, nested);
        if (body.trim()) blocks.push({ locator: `${kind}:${labels.get(n) ?? ++note}`, kind, text: body });
      } else paragraphs(kids(n), false); // Text boxes, headers and footers keep their own paragraphs.
      nested.forEach(emit);
    };
    const paragraphs = (nodes: XNode[], top: boolean) => {
      for (const p of nodes.filter(n => tag(n) === "p")) {
        const later: XNode[] = [];
        const value = text(kids(p), n => later.push(n));
        const a = attrs(p);
        const isHeading = top && (heads.styles.has(a.styleIDRef) || heads.shapes.has(a.paraPrIDRef));
        if (value.trim()) {
          paragraph++;
          if (isHeading) heading = value.trim().slice(0, 160);
          blocks.push({ locator: `heading:${heading}/paragraph:${paragraph}`, kind: isHeading ? "heading" : "paragraph", text: value });
        }
        later.forEach(emit);
      }
    };
    for (const name of sections) {
      for (const sec of xml(files, name, "HWPX")) paragraphs(kids(sec).length ? kids(sec) : [sec], true);
    }
    if (Object.keys(files).some(n => n.startsWith("BinData/"))) warnings.push("HWPX contains embedded images that require human inspection");
    return finish(hwpxPlugin, blocks, warnings);
  },
};

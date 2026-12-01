/**
 * HWP 5.x binary (OLE compound file). BodyText/Section* record streams, raw-deflated when the
 * FileHeader says so. Password-protected and distribution documents are refused, not guessed.
 */
import fs from "node:fs";
import zlib from "node:zlib";
import CFB from "cfb";
import { type DocumentPlugin, DocumentPluginError, type ParsedBlock, finish } from "./common.ts";
import { messages } from "../i18n.ts";

// Messages the reviewer reads; they follow the request's interface language.
const say = messages({
  notHwp: "HWP 5 문서가 아닙니다. 한/글 97 이전 파일은 HWPX 또는 DOCX로 저장한 뒤 올려 주세요.",
  encrypted: "암호가 걸린 HWP 문서는 읽을 수 없습니다. 암호를 해제한 뒤 올려 주세요.",
  distribution: "배포용 HWP 문서는 본문이 암호화되어 있어 읽을 수 없습니다. 원본을 HWPX로 저장해 올려 주세요.",
}, {
  notHwp: "This is not an HWP 5 document. Save files from Hangul 97 or earlier as HWPX or DOCX and upload again.",
  encrypted: "Password-protected HWP documents cannot be read. Remove the password and upload again.",
  distribution: "Distribution-only HWP documents have an encrypted body and cannot be read. Save the original as HWPX and upload it.",
});

const BEGIN = 0x10;
// HWPTAG_STYLE is BEGIN + 10 (0x1A); it was BEGIN + 26, so no style was found and no paragraph was a heading.
export const TAG = { STYLE: BEGIN + 10, PARA_HEADER: BEGIN + 50, PARA_TEXT: BEGIN + 51, CTRL_HEADER: BEGIN + 55, LIST_HEADER: BEGIN + 56, TABLE: BEGIN + 61 } as const;
const MAX_STREAM = 200 * 1024 * 1024;
type Rec = { tag: number; level: number; data: Buffer };

/** Split a record stream: 32-bit header of tag (10 bits), level (10) and size (12, 0xFFF = next u32). */
export function records(buf: Buffer): Rec[] {
  const out: Rec[] = [];
  for (let at = 0; at + 4 <= buf.length;) {
    const head = buf.readUInt32LE(at); at += 4;
    let size = head >>> 20;
    if (size === 0xfff) { if (at + 4 > buf.length) break; size = buf.readUInt32LE(at); at += 4; }
    if (at + size > buf.length) throw new DocumentPluginError("HWP record runs past the end of its stream");
    out.push({ tag: head & 0x3ff, level: (head >>> 10) & 0x3ff, data: buf.subarray(at, at + size) });
    at += size;
  }
  return out;
}

// Control characters in PARA_TEXT: char controls occupy one unit; inline/extended controls occupy eight.
// A footnote or endnote control (extended code 17) is replaced by noteMark's reference text.
const CHAR_CONTROLS = new Set([0, 10, 13, 24, 25, 26, 27, 28, 29, 30, 31]);
export function paraText(data: Buffer, noteMark?: () => string): string {
  let out = "";
  for (let i = 0; i + 1 < data.length;) {
    const c = data.readUInt16LE(i);
    if (c >= 32) { out += String.fromCharCode(c); i += 2; continue; }
    if (CHAR_CONTROLS.has(c)) { if (c === 10) out += "\n"; else if (c >= 24 && c <= 30) out += c === 24 ? "-" : " "; i += 2; continue; }
    if (c === 9) out += "\t";
    if (c === 17 && noteMark && i + 6 <= data.length && ["fn  ", "en  "].includes(ctrlId(data.subarray(i + 2)))) out += noteMark();
    i += 16;
  }
  return out;
}

const ctrlId = (data: Buffer) => data.length >= 4 ? String.fromCharCode(data[3], data[2], data[1], data[0]) : "";
const isNote = (id: string) => id === "fn  " || id === "en  ";
const headingStyle = /^(개요|outline|heading|제목|title)/i;

function stream(cfb: CFB.CFB$Container, name: string, compressed: boolean): Buffer | undefined {
  const entry = CFB.find(cfb, name);
  if (!entry?.content) return undefined;
  const raw = Buffer.from(entry.content as Uint8Array);
  if (!compressed) return raw;
  try { return zlib.inflateRawSync(raw, { maxOutputLength: MAX_STREAM }); }
  catch (e) { throw new DocumentPluginError(`HWP ${name} stream cannot be decompressed: ${e instanceof Error ? e.message : e}`); }
}

/** Style indexes whose Korean or English name marks an outline heading. */
function headingStyles(docInfo: Buffer | undefined): Set<number> {
  const out = new Set<number>();
  if (!docInfo) return out;
  let index = 0;
  for (const r of records(docInfo)) {
    if (r.tag !== TAG.STYLE) continue;
    const local = r.data.readUInt16LE(0), name = r.data.subarray(2, 2 + local * 2).toString("utf16le");
    const engLen = r.data.length >= 4 + local * 2 ? r.data.readUInt16LE(2 + local * 2) : 0;
    const eng = r.data.subarray(4 + local * 2, 4 + local * 2 + engLen * 2).toString("utf16le");
    if (headingStyle.test(name) || headingStyle.test(eng)) out.add(index);
    index++;
  }
  return out;
}

export const hwpPlugin: DocumentPlugin = {
  id: "hwp", version: 2, extensions: [".hwp"], label: "HWP",
  async parse(file) {
    let cfb: CFB.CFB$Container;
    try { cfb = CFB.read(fs.readFileSync(file), { type: "buffer" }); }
    catch { throw new DocumentPluginError(say().notHwp); }
    const header = CFB.find(cfb, "FileHeader")?.content as Uint8Array | undefined;
    if (!header || Buffer.from(header).subarray(0, 17).toString("latin1") !== "HWP Document File") throw new DocumentPluginError("HWP FileHeader is missing; not an HWP 5 document");
    const flags = Buffer.from(header).readUInt32LE(36);
    if (flags & 0x2) throw new DocumentPluginError(say().encrypted);
    if (flags & 0x4) throw new DocumentPluginError(say().distribution);
    const compressed = !!(flags & 0x1);
    const heads = headingStyles(stream(cfb, "DocInfo", compressed));
    const sections = cfb.FullPaths.map(p => p.match(/\/BodyText\/Section(\d+)$/i)).filter((m): m is RegExpMatchArray => !!m)
      .sort((a, b) => Number(a[1]) - Number(b[1])).map(m => m.input!);
    if (!sections.length) throw new DocumentPluginError("HWP has no BodyText sections");

    const blocks: ParsedBlock[] = [], warnings: string[] = [];
    // Notes are numbered in reading order twice: by their reference in the text and by their
    // control; both counts meet at the same note, which gives the [^n] its "footnote:n" block.
    let heading = "Document", paragraph = 0, table = 0, note = 0, mark = 0;
    const noteMark = () => `[^${++mark}]`;
    for (const name of sections) {
      const recs = records(stream(cfb, name.replace(/^Root Entry\//, "/"), compressed) ?? Buffer.alloc(0));
      // Controls open at the record level of their CTRL_HEADER; paragraphs nested deeper belong to them.
      const controls: { level: number; id: string; row?: number; rows?: Map<number, string[]>; cells?: boolean; texts?: string[]; note?: number }[] = [];
      const close = (level: number) => {
        while (controls.length && controls.at(-1)!.level >= level) {
          const c = controls.pop()!;
          if (c.id === "tbl " && c.rows) {
            for (const t of c.texts ?? []) { paragraph++; blocks.push({ locator: `heading:${heading}/paragraph:${paragraph}`, kind: "paragraph", text: t }); } // Caption.
            table++;
            for (const [r, cells] of [...c.rows].sort((a, b) => a[0] - b[0])) {
              const row = cells.map(x => x.trim()).filter(Boolean).join(" | ");
              if (row) blocks.push({ locator: `table:${table}/row:${r + 1}`, kind: "table_row", text: row });
            }
          } else if (isNote(c.id) && c.texts?.length) {
            blocks.push({ locator: `${c.id === "fn  " ? "footnote" : "endnote"}:${c.note}`, kind: c.id === "fn  " ? "footnote" : "endnote", text: c.texts.join("\n") });
          } else if (c.texts?.length) for (const t of c.texts) { paragraph++; blocks.push({ locator: `heading:${heading}/paragraph:${paragraph}`, kind: "paragraph", text: t }); }
        }
      };
      let style = -1;
      for (const r of recs) {
        if (r.tag === TAG.CTRL_HEADER) {
          close(r.level);
          const id = ctrlId(r.data);
          if (id === "gso " || id === "$pic" || id === "eqed" || id === "$ole") warnings.push(`HWP contains embedded ${id === "eqed" ? "equations" : "objects"} that require human inspection`);
          controls.push({ level: r.level, id, texts: [], ...(id === "tbl " ? { rows: new Map() } : {}), ...(isNote(id) ? { note: ++note } : {}) });
        } else if (r.tag === TAG.TABLE) {
          const owner = controls.findLast(c => c.level < r.level);
          if (owner?.rows) owner.cells = true; // List headers before the TABLE record are captions, after it cells.
        } else if (r.tag === TAG.LIST_HEADER) {
          close(r.level);
          // Cell list header: paragraph count u16, unknown u16, flags u32, then column u16, row u16 (pyhwp layout).
          const owner = controls.findLast(c => c.level < r.level);
          if (owner?.rows && owner.cells && r.data.length >= 12) {
            const row = r.data.readUInt16LE(10);
            owner.row = row;
            owner.rows.set(row, [...(owner.rows.get(row) ?? []), ""]);
          }
        } else if (r.tag === TAG.PARA_HEADER) {
          close(r.level);
          style = r.data.length > 10 ? r.data.readUInt8(10) : -1;
        } else if (r.tag === TAG.PARA_TEXT) {
          const value = paraText(r.data, noteMark).trim();
          if (!value) continue;
          if (r.level <= 1 && !controls.some(c => c.level < r.level)) {
            paragraph++;
            const isHeading = heads.has(style);
            if (isHeading) heading = value.slice(0, 160);
            blocks.push({ locator: `heading:${heading}/paragraph:${paragraph}`, kind: isHeading ? "heading" : "paragraph", text: value });
          } else {
            const owner = controls.findLast(c => c.level < r.level);
            if (owner?.rows && owner.cells && owner.row !== undefined) {
              const cells = owner.rows.get(owner.row)!; cells[cells.length - 1] = [cells.at(-1), value].filter(Boolean).join("\n");
            } else owner?.texts?.push(value);
          }
        }
      }
      close(0);
    }
    if (cfb.FullPaths.some(p => /\/BinData\//i.test(p))) warnings.push("HWP contains embedded images that require human inspection");
    return finish(hwpPlugin, blocks, warnings);
  },
};

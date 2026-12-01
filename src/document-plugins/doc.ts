/**
 * Word 97-2003 binary (.doc), read natively: FIB → piece table (CLX) → text, with paragraph
 * style and table-row marks from the PAPX FKPs. No converter or external program is involved.
 * Word 6/95 files, encrypted files and fast-saved remnants outside the piece table are not read.
 */
import fs from "node:fs";
import CFB from "cfb";
import { type DocumentPlugin, DocumentPluginError, type ParsedBlock, finish } from "./common.ts";
import { messages } from "../i18n.ts";

// Messages the reviewer reads; they follow the request's interface language.
const say = messages({
  notDoc: "Word 97-2003 DOC 파일이 아닙니다. 확장자가 실제 형식과 맞는지 확인하세요.",
  oldWord: "Word 6/95 문서는 읽을 수 없습니다. DOCX로 저장해 올려 주세요.",
  encrypted: "암호가 걸린 DOC 문서는 읽을 수 없습니다. 암호를 해제한 뒤 올려 주세요.",
}, {
  notDoc: "This is not a Word 97-2003 DOC file. Check that the file extension matches its format.",
  oldWord: "Word 6/95 documents cannot be read. Save as DOCX and upload again.",
  encrypted: "Password-protected DOC documents cannot be read. Remove the password and upload again.",
});

type Piece = { cp: number; end: number; fc: number; compressed: boolean };
const cp1252 = new TextDecoder("windows-1252");

/** Pieces from the CLX: skip Prc entries (0x01), then read the PlcPcd of the Pcdt (0x02). */
function pieces(table: Buffer, fc: number, lcb: number): Piece[] {
  if (!lcb || fc + lcb > table.length) throw new DocumentPluginError("DOC has no piece table (CLX)");
  let at = fc;
  while (table[at] === 0x01) at += 3 + table.readInt16LE(at + 1);
  if (table[at] !== 0x02) throw new DocumentPluginError("DOC piece table is malformed");
  const size = table.readUInt32LE(at + 1), plc = at + 5, n = (size - 4) / 12;
  if (!Number.isInteger(n) || n < 1 || plc + size > table.length) throw new DocumentPluginError("DOC piece table is malformed");
  return Array.from({ length: n }, (_, i) => {
    const raw = table.readUInt32LE(plc + (n + 1) * 4 + i * 8 + 2);
    const compressed = !!(raw & 0x40000000);
    return { cp: table.readUInt32LE(plc + i * 4), end: table.readUInt32LE(plc + (i + 1) * 4), fc: compressed ? (raw & 0x3fffffff) / 2 : raw & 0x3fffffff, compressed };
  });
}

/** Text of CPs [from, to) and, per character, its file offset (to find each paragraph mark's PAPX). */
function text(word: Buffer, list: Piece[], from: number, to: number): { chars: string[]; fcs: number[] } {
  const chars: string[] = [], fcs: number[] = [];
  for (const p of list) {
    const a = Math.max(from, p.cp), b = Math.min(to, p.end);
    // Piece ranges come from the file: never walk more characters than the stream could hold.
    if (b > a && chars.length + (b - a) > word.length) throw new DocumentPluginError("DOC piece table points past its text");
    for (let cp = a; cp < b; cp++) {
      const off = p.fc + (cp - p.cp) * (p.compressed ? 1 : 2);
      if (off + (p.compressed ? 1 : 2) > word.length) throw new DocumentPluginError("DOC text runs past the end of its stream");
      chars.push(p.compressed ? cp1252.decode(word.subarray(off, off + 1)) : word.toString("utf16le", off, off + 2)); fcs.push(off);
    }
  }
  return { chars, fcs };
}

/** CPs of a PLC in the table stream: n + 1 positions before n data elements of `size` bytes. */
function plcPositions(table: Buffer, fc: number, lcb: number, size: number): number[] {
  if (!lcb) return [];
  const n = (lcb - 4) / (4 + size);
  if (!Number.isInteger(n) || n < 0 || fc + lcb > table.length) throw new DocumentPluginError("DOC note table is malformed");
  return Array.from({ length: n + 1 }, (_, i) => table.readUInt32LE(fc + i * 4));
}

/**
 * Paragraph properties by file offset: style index (istd) and whether the mark ends a table row
 * (sprmPFTtp). A PAPX too large for its FKP page (a wide table row's properties, say) is in the
 * Data stream, named by sprmPHugePapx (0x6646): there, a 2-byte size and the sprms.
 */
function paragraphProps(word: Buffer, table: Buffer, fc: number, lcb: number, data?: Buffer) {
  const runs: { start: number; end: number; istd: number; ttp: boolean; inTable: boolean }[] = [];
  if (lcb >= 8 && fc + lcb <= table.length) {
    const n = (lcb - 4) / 8;
    for (let i = 0; i < n; i++) {
      const page = (table.readUInt32LE(fc + (n + 1) * 4 + i * 4) & 0x3fffff) * 512;
      if (page + 512 > word.length) continue;
      const crun = word[page + 511];
      for (let r = 0; r < crun; r++) {
        const start = word.readUInt32LE(page + r * 4), end = word.readUInt32LE(page + (r + 1) * 4);
        const offset = word[page + (crun + 1) * 4 + r * 13] * 2;
        let istd = 0, ttp = false, inTable = false;
        if (offset) {
          let at = page + offset, cb = word[at++] * 2;
          if (!cb) cb = word[at++] * 2; else cb -= 1;
          const stop = Math.min(at + cb, page + 511);
          istd = word.readUInt16LE(at);
          const sprms = (buf: Buffer, from: number, to: number, huge: boolean) => {
            for (let s = from; s + 2 <= to;) {
              const op = buf.readUInt16LE(s), spra = op >> 13; s += 2;
              if (s >= buf.length) break;
              if (op === 0x2417) ttp = buf[s] === 1;
              if (op === 0x2416) inTable = buf[s] === 1;
              if (op === 0x6646 && !huge && data && s + 4 <= buf.length) {
                const where = buf.readUInt32LE(s);
                if (where + 2 <= data.length) sprms(data, where + 2, Math.min(data.length, where + 2 + data.readUInt16LE(where)), true);
              }
              const len = spra === 0 || spra === 1 ? 1 : spra === 2 || spra === 4 || spra === 5 ? 2 : spra === 3 ? 4 : spra === 7 ? 3
                : op === 0xd608 ? buf.readUInt16LE(s) + 1 : buf[s] + 1;
              s += len;
            }
          };
          sprms(word, at + 2, stop, false);
        }
        runs.push({ start, end, istd, ttp, inTable });
      }
    }
  }
  return (at: number) => runs.find(r => r.start <= at && at < r.end) ?? { istd: 0, ttp: false, inTable: false };
}

export const docPlugin: DocumentPlugin = {
  id: "doc", version: 2, extensions: [".doc"], label: "DOC",
  async parse(file) {
    let cfb: CFB.CFB$Container;
    try { cfb = CFB.read(fs.readFileSync(file), { type: "buffer" }); }
    catch { throw new DocumentPluginError(say().notDoc); }
    const stream = (name: string) => { const e = CFB.find(cfb, "/" + name); return e?.content ? Buffer.from(e.content as Uint8Array) : undefined; };
    const word = stream("WordDocument");
    if (!word || word.length < 0x200 || word.readUInt16LE(0) !== 0xa5ec) throw new DocumentPluginError(say().notDoc);
    if (word.readUInt16LE(2) < 101) throw new DocumentPluginError(say().oldWord);
    const flags = word.readUInt16LE(0x0a);
    if (flags & 0x0100) throw new DocumentPluginError(say().encrypted);
    const table = stream(flags & 0x0200 ? "1Table" : "0Table");
    if (!table) throw new DocumentPluginError("DOC table stream is missing");
    const csw = word.readUInt16LE(32), lw = 34 + csw * 2 + 2, cslw = word.readUInt16LE(34 + csw * 2), rg = lw + cslw * 4 + 2;
    const ccp = (i: number) => word.readUInt32LE(lw + i * 4), pair = (i: number) => [word.readUInt32LE(rg + i * 8), word.readUInt32LE(rg + i * 8 + 4)] as const;
    const [ccpText, ccpFtn, ccpHdd, ccpAtn, ccpEdn] = [ccp(3), ccp(4), ccp(5), ccp(7), ccp(8)];
    const list = pieces(table, ...pair(33)), props = paragraphProps(word, table, ...pair(13), stream("Data"));
    const blocks: ParsedBlock[] = [], warnings: string[] = [];
    let heading = "Document", paragraph = 0, tableNo = 0, note = 0;

    // Notes: PlcffndRef/PlcfendRef give each reference's CP in the text; PlcffndTxt/PlcfendTxt
    // where each note's text starts in its story. A reference becomes [^n] (endnotes [^en]).
    const pairs = word.readUInt16LE(rg - 2);
    const plc = (i: number, size: number) => i < pairs ? plcPositions(table, ...pair(i), size) : [];
    const notePlan = [["footnote", "", plc(2, 2), plc(3, 0), ccpText], ["endnote", "e", plc(46, 2), plc(47, 0), ccpText + ccpFtn + ccpHdd + ccpAtn]] as const;
    const references = new Map<number, string>();
    for (const [, prefix, refs, starts] of notePlan) {
      if (refs.length > 1 && starts.length >= refs.length) refs.slice(0, -1).forEach((cp, i) => references.set(cp, `[^${prefix}${i + 1}]`));
    }

    // Fields keep their displayed result: drop 0x13…0x14 instructions, keep 0x14…0x15 results.
    const story = (from: number, to: number, emit: (value: string, mark: string, fc: number) => void) => {
      const { chars, fcs } = text(word, list, from, to);
      let current = "", fields: boolean[] = [];
      chars.forEach((ch, i) => {
        const c = ch.charCodeAt(0);
        if (c === 0x02 && from === 0) { current += references.get(i) ?? ""; return; }
        if (c === 0x13) { fields.push(true); return; }
        if (c === 0x14) { if (fields.length) fields[fields.length - 1] = false; return; }
        if (c === 0x15) { fields.pop(); return; }
        if (fields.some(f => f)) return;
        if (c === 0x0d || c === 0x07 || c === 0x0c) { emit(current, ch, fcs[i]); current = ""; return; }
        if (c === 0x01 || c === 0x08) { warnings.push("DOC contains embedded images or objects that require human inspection"); return; }
        if (c === 0x0b) current += "\n"; else if (c === 0x09) current += "\t"; else if (c === 0x1e) current += "-";
        else if (c >= 0x20 || c === 0x0a) current += ch;
      });
      if (current.trim()) emit(current, "", -1);
    };
    let cells: string[] = [], cell: string[] = [], row = 0;
    story(0, ccpText, (value, mark, fc) => {
      const p = fc >= 0 ? props(fc) : { istd: 0, ttp: false, inTable: false };
      if (mark === "\r" && p.inTable && !p.ttp) { cell.push(value); return; } // A paragraph inside a multi-paragraph cell.
      if (mark === "\x07") {
        if (!p.ttp) { cells.push([...cell, value].join("\n").trim()); cell = []; return; }
        if (!row) tableNo++;
        row++;
        const joined = cells.filter(Boolean).join(" | ");
        if (joined) blocks.push({ locator: `table:${tableNo}/row:${row}`, kind: "table_row", text: joined });
        cells = []; return;
      }
      row = 0;
      if (!value.trim()) return;
      paragraph++;
      // Built-in styles keep fixed indexes: istd 1–9 are Heading 1–9 whatever their localized names.
      const isHeading = p.istd >= 1 && p.istd <= 9;
      if (isHeading) heading = value.trim().slice(0, 160);
      blocks.push({ locator: `heading:${heading}/paragraph:${paragraph}`, kind: isHeading ? "heading" : "paragraph", text: value });
    });
    // With its note table, one block per note, numbered as its reference; without it, one block
    // per note paragraph. The note's own auto-number character (0x02) is dropped.
    for (const [kind, prefix, refs, starts, base] of notePlan) {
      const count = kind === "footnote" ? ccpFtn : ccpEdn;
      if (!count) continue;
      if (refs.length > 1 && starts.length >= refs.length) {
        for (let i = 0; i + 1 < refs.length; i++) {
          const parts: string[] = [];
          story(base + starts[i], base + Math.min(starts[i + 1], count), value => { if (value.trim()) parts.push(value); });
          if (parts.length) blocks.push({ locator: `${kind}:${prefix}${i + 1}`, kind, text: parts.join("\n") });
        }
      } else story(base, base + count, value => { if (value.trim()) { note++; blocks.push({ locator: `${kind}:${note}`, kind, text: value }); } });
    }
    if (ccpHdd) warnings.push("DOC headers and footers are not extracted; check them in the original");
    // Pictures and shapes are found by their characters above (0x01, 0x08); embedded OLE objects
    // live in ObjectPool. A Data stream alone may hold only large paragraph properties.
    if (cfb.FullPaths.some(p => /\/ObjectPool$/i.test(p))) warnings.push("DOC contains embedded images or objects that require human inspection");
    return finish(docPlugin, blocks, warnings);
  },
};

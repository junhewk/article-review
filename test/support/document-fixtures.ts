/** Synthetic HWPX and HWP 5 manuscripts for plugin tests; no real manuscript content. */
import zlib from "node:zlib";
import CFB from "cfb";
import { zipSync, strToU8 } from "fflate";
import { TAG } from "../../src/document-plugins/hwp.ts";

const HP = 'xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section"';
const run = (text: string) => `<hp:run charPrIDRef="0"><hp:t>${text}</hp:t></hp:run>`;
const p = (body: string, style = "0") => `<hp:p id="0" paraPrIDRef="0" styleIDRef="${style}">${body}</hp:p>`;
const cell = (text: string) => `<hp:tc><hp:subList>${p(run(text))}</hp:subList></hp:tc>`;

export function hwpxFixture(extra: Record<string, Uint8Array> = {}): Uint8Array {
  const section = `<?xml version="1.0" encoding="UTF-8"?><hs:sec ${HP}>`
    + p(run("서론"), "1")
    + p(run("합성 원고는 42명의 기록을 다룬다.") + `<hp:run><hp:t>탭<hp:tab/>뒤 문장.</hp:t></hp:run>`)
    + p(`<hp:run><hp:tbl><hp:tr>${cell("집단")}${cell("n")}</hp:tr><hp:tr>${cell("A")}${cell("21")}</hp:tr></hp:tbl></hp:run>`)
    + p(run("각주가 달린 문장.") + `<hp:run><hp:ctrl><hp:footNote><hp:subList>${p(run("합성 각주 내용."))}</hp:subList></hp:footNote></hp:ctrl></hp:run>`)
    + p(run("방법"), "1")
    + p(run("둘째 절의 문단."))
    + "</hs:sec>";
  const header = `<?xml version="1.0" encoding="UTF-8"?><hh:head xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head"><hh:refList><hh:styles>`
    + `<hh:style id="0" type="PARA" name="바탕글" engName="Normal"/><hh:style id="1" type="PARA" name="개요 1" engName="Outline 1"/></hh:styles></hh:refList></hh:head>`;
  const hpf = `<?xml version="1.0" encoding="UTF-8"?><opf:package xmlns:opf="http://www.idpf.org/2007/opf/"><opf:manifest>`
    + `<opf:item id="header" href="Contents/header.xml" media-type="application/xml"/><opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/>`
    + `</opf:manifest><opf:spine><opf:itemref idref="section0"/></opf:spine></opf:package>`;
  return zipSync({ mimetype: strToU8("application/hwp+zip"), "Contents/content.hpf": strToU8(hpf), "Contents/header.xml": strToU8(header),
    "Contents/section0.xml": strToU8(section), "BinData/image1.png": new Uint8Array([137, 80, 78, 71]), ...extra });
}

function record(tag: number, level: number, data: Buffer): Buffer {
  const big = data.length >= 0xfff, head = Buffer.alloc(big ? 8 : 4);
  head.writeUInt32LE(((tag & 0x3ff) | ((level & 0x3ff) << 10) | ((big ? 0xfff : data.length) << 20)) >>> 0);
  if (big) head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data]);
}
const u16 = (...n: number[]) => Buffer.concat(n.map(v => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; }));
const bstr = (s: string) => Buffer.concat([u16(s.length), Buffer.from(s, "utf16le")]);
const text = (s: string) => Buffer.concat([Buffer.from(s, "utf16le"), u16(13)]);
const paraHeader = (style: number) => { const b = Buffer.alloc(22); b.writeUInt8(style, 10); return b; };
const ctrl = (id: string) => Buffer.from([...id].reverse().join(""), "latin1");
const cellHeader = (col: number, row: number) => { const b = Buffer.alloc(34); b.writeUInt16LE(1, 0); b.writeUInt16LE(col, 8); b.writeUInt16LE(row, 10); return b; };
// An extended control in PARA_TEXT occupies eight UTF-16 units: code, 4-char ID, then the code again.
const inlineControl = (code: number, id: string) => Buffer.concat([u16(code), ctrl(id), Buffer.alloc(8), u16(code)]);

export function hwpFixture(flags = 0x1): Buffer {
  const deflate = (b: Buffer) => flags & 0x1 ? zlib.deflateRawSync(b) : b;
  const header = Buffer.alloc(256); header.write("HWP Document File", 0, "latin1"); header.writeUInt32LE(0x05000300, 32); header.writeUInt32LE(flags, 36);
  const docInfo = Buffer.concat([record(TAG.STYLE, 1, Buffer.concat([bstr("바탕글"), bstr("Normal"), Buffer.alloc(8)])),
    record(TAG.STYLE, 1, Buffer.concat([bstr("개요 1"), bstr("Outline 1"), Buffer.alloc(8)]))]);
  const para = (style: number, s: string, level = 0) => [record(TAG.PARA_HEADER, level, paraHeader(style)), record(TAG.PARA_TEXT, level + 1, text(s))];
  const body = Buffer.concat([
    ...para(1, "서론"),
    ...para(0, "합성 원고는 42명의 기록을 다룬다."),
    record(TAG.PARA_HEADER, 0, paraHeader(0)), record(TAG.PARA_TEXT, 1, Buffer.concat([inlineControl(11, "tbl "), u16(13)])),
    record(TAG.CTRL_HEADER, 1, ctrl("tbl ")), record(TAG.TABLE, 2, Buffer.alloc(18)),
    ...[["집단", 0, 0], ["n", 1, 0], ["A", 0, 1], ["21", 1, 1]].flatMap(([s, c, r]) => [record(TAG.LIST_HEADER, 2, cellHeader(c as number, r as number)), ...para(0, s as string, 2)]),
    record(TAG.PARA_HEADER, 0, paraHeader(0)), record(TAG.PARA_TEXT, 1, Buffer.concat([Buffer.from("각주가 달린 문장.", "utf16le"), inlineControl(17, "fn  "), u16(13)])),
    record(TAG.CTRL_HEADER, 1, ctrl("fn  ")), record(TAG.LIST_HEADER, 2, Buffer.alloc(8)), ...para(0, "합성 각주 내용.", 2),
    ...para(1, "방법"),
    ...para(0, "둘째 절의 문단."),
  ]);
  const cfb = CFB.utils.cfb_new();
  CFB.utils.cfb_add(cfb, "/FileHeader", header);
  CFB.utils.cfb_add(cfb, "/DocInfo", deflate(docInfo));
  CFB.utils.cfb_add(cfb, "/BodyText/Section0", deflate(body));
  CFB.utils.cfb_add(cfb, "/BinData/BIN0001.png", Buffer.from([137, 80, 78, 71]));
  return Buffer.from(CFB.write(cfb, { type: "buffer" }) as Uint8Array);
}

/** huge: the paragraph's table sprms go to the Data stream, named by sprmPHugePapx (as Word does for a wide row). */
type DocPara = { text: string; istd?: number; ttp?: boolean; inTable?: boolean; compressed?: boolean; huge?: boolean };
/** A minimal Word 97 binary: FIB, one piece per paragraph (8-bit or UTF-16), one PAPX FKP, and a footnote story.
 * With noteTables, the footnote reference and text PLCs: each \x02 in the main text is a reference, and each
 * footnote paragraph starting with \x02 starts a note. */
export function docFixture(main: DocPara[], footnotes: DocPara[] = [], flags = 0x0200, noteTables = false): Buffer {
  const all = [...main, ...footnotes], textStart = 1024, word = Buffer.alloc(8192);
  let fc = textStart, cp = 0;
  const placed = all.map(p => {
    const bytes = p.compressed ? Buffer.from(p.text, "latin1") : Buffer.from(p.text, "utf16le");
    bytes.copy(word, fc); const at = { ...p, fc, end: fc + bytes.length, cp, cpEnd: cp + p.text.length }; fc += bytes.length; cp += p.text.length; return at;
  });
  word.writeUInt16LE(0xa5ec, 0); word.writeUInt16LE(0x00c1, 2); word.writeUInt16LE(flags, 0x0a);
  word.writeUInt16LE(14, 32); const lw = 34 + 28 + 2; word.writeUInt16LE(22, 62);
  const rg = lw + 88 + 2; word.writeUInt16LE(93, lw + 88);
  word.writeUInt32LE(main.reduce((n, p) => n + p.text.length, 0), lw + 12);
  word.writeUInt32LE(footnotes.reduce((n, p) => n + p.text.length, 0), lw + 16);
  // FKP at page 4 (offset 2048): run boundaries, BX offsets, then PAPX (istd + sprms) packed from the end.
  const page = 2048, crun = placed.length;
  placed.forEach((p, i) => word.writeUInt32LE(p.fc, page + i * 4)); word.writeUInt32LE(placed.at(-1)!.end, page + crun * 4);
  let tail = 510;
  const data: Buffer[] = [];
  let dataLength = 0;
  placed.forEach((p, i) => {
    const tableSprms = Buffer.concat([...(p.inTable ? [Buffer.from([0x16, 0x24, 1])] : []), ...(p.ttp ? [Buffer.from([0x17, 0x24, 1])] : [])]);
    let inPage = tableSprms;
    if (p.huge) {
      const record = Buffer.concat([u16(tableSprms.length), tableSprms]);
      inPage = Buffer.concat([Buffer.from([0x46, 0x66]), u32(dataLength)]);
      data.push(record); dataLength += record.length;
    }
    const grpprl = Buffer.concat([u16(p.istd ?? 0), inPage]);
    const papx = grpprl.length % 2 ? Buffer.concat([Buffer.from([(grpprl.length + 1) / 2]), grpprl]) : Buffer.concat([Buffer.from([0, grpprl.length / 2]), grpprl]);
    tail = (tail - papx.length) & ~1; papx.copy(word, page + tail);
    word[page + (crun + 1) * 4 + i * 13] = tail / 2;
  });
  word[page + 511] = crun;
  const pcd = placed.map(p => { const b = Buffer.alloc(8); b.writeUInt32LE(p.compressed ? (p.fc * 2) | 0x40000000 : p.fc, 2); return b; });
  const plcPcd = Buffer.concat([...placed.map(p => u32(p.cp)), u32(placed.at(-1)!.cpEnd), ...pcd]);
  const clx = Buffer.concat([Buffer.from([0x01]), u16(2), Buffer.from([0, 0]), Buffer.from([0x02]), u32(plcPcd.length), plcPcd]);
  const bte = Buffer.concat([u32(textStart), u32(placed.at(-1)!.end), u32(page / 512)]);
  const mainText = main.map(p => p.text).join(""), noteText = footnotes.map(p => p.text).join("");
  const refs = [...mainText].flatMap((c, i) => c === "\x02" ? [i] : []);
  let at = 0; const starts = footnotes.flatMap(p => { const start = at; at += p.text.length; return p.text.startsWith("\x02") ? [start] : []; });
  const lastEnd = footnotes.filter(p => p.text.startsWith("\x02")).length ? noteText.lastIndexOf("\r", noteText.length - 2) + 1 : 0;
  const plcRef = noteTables ? Buffer.concat([...refs.map(u32), u32(mainText.length), ...refs.map(() => u16(1))]) : Buffer.alloc(0);
  const plcTxt = noteTables ? Buffer.concat([...starts.map(u32), u32(lastEnd), u32(noteText.length)]) : Buffer.alloc(0);
  const table = Buffer.concat([clx, bte, plcRef, plcTxt]);
  word.writeUInt32LE(0, rg + 33 * 8); word.writeUInt32LE(clx.length, rg + 33 * 8 + 4);
  word.writeUInt32LE(clx.length, rg + 13 * 8); word.writeUInt32LE(bte.length, rg + 13 * 8 + 4);
  word.writeUInt32LE(clx.length + bte.length, rg + 2 * 8); word.writeUInt32LE(plcRef.length, rg + 2 * 8 + 4);
  word.writeUInt32LE(clx.length + bte.length + plcRef.length, rg + 3 * 8); word.writeUInt32LE(plcTxt.length, rg + 3 * 8 + 4);
  const cfb = CFB.utils.cfb_new();
  CFB.utils.cfb_add(cfb, "/WordDocument", word);
  CFB.utils.cfb_add(cfb, flags & 0x0200 ? "/1Table" : "/0Table", table);
  if (data.length) CFB.utils.cfb_add(cfb, "/Data", Buffer.concat(data));
  return Buffer.from(CFB.write(cfb, { type: "buffer" }) as Uint8Array);
}
function u32(n: number) { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; }

export const docParagraphs: DocPara[] = [
  { text: "서론\r", istd: 1 },
  { text: "합성 원고는 42명의 기록을 다룬다.\r" },
  { text: "집단\x07", inTable: true }, { text: "n\x07", inTable: true }, { text: "\x07", inTable: true, ttp: true },
  { text: "A\x07", inTable: true }, { text: "21\x07", inTable: true }, { text: "\x07", inTable: true, ttp: true },
  { text: "각주가 달린 문장\x02.\r" },
  { text: "방법\r", istd: 2 },
  { text: "Field \x13 HYPERLINK \"x\" \x14result\x15 kept.\r", compressed: true },
];
export const docFootnotes: DocPara[] = [{ text: "\x02합성 각주 내용.\r" }, { text: "\r" }];

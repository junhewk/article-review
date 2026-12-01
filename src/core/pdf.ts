/**
 * core/src/crp_core/parsers.py's parse_pdf on pdf.js instead of pdfminer.six: each page's
 * characters are rebuilt from pdf.js's operator list with pdfminer's text-state arithmetic
 * (pdfinterp's text operators, pdfdevice.render_string_horizontal, LTChar's box), then grouped by
 * pdfminer's layout analysis (pdf-layout.ts). Text inside form XObjects is left out, as pdfminer
 * leaves it in LTFigures that parse_pdf does not read; images are counted at every depth.
 *
 * pdf.js reads only the file's bytes: character maps, standard fonts and its decoders come from
 * the installed package, or from a folder a bundle sets with setPdfjsDataRoot (never a URL); fonts
 * are not handed to a renderer, and no worker script is fetched: the worker's module is imported
 * here and handed to pdf.js's in-process ("fake") worker. Differences from pdfminer that remain are recorded in docs/typescript-port.md.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { ReviewError } from "./errors.ts";
import { cpLength } from "./compat/text.ts";
import { descriptorDescents } from "./pdf-fonts.ts";
import { pageBoxes, type Char, type PageBox, type Rect } from "./pdf-layout.ts";
import { pdfBlocks } from "./pdf-pages.ts";
import { clean, segment, type ParsedDocument, type Segment } from "./parsers.ts";

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** pdfminer.utils.mult_matrix(m1, m0): m1 then m0. */
function mult([a1, b1, c1, d1, e1, f1]: Matrix, [a0, b0, c0, d0, e0, f0]: Matrix): Matrix {
  return [a0 * a1 + c0 * b1, b0 * a1 + d0 * b1, a0 * c1 + c0 * d1, b0 * c1 + d0 * d1, a0 * e1 + c0 * f1 + e0, b0 * e1 + d0 * f1 + f0];
}
const translate = ([a, b, c, d, e, f]: Matrix, x: number, y: number): Matrix => [a, b, c, d, x * a + y * c + e, x * b + y * d + f];
function applyRect([a, b, c, d, e, f]: Matrix, [x0, y0, x1, y1]: Rect): Rect {
  const pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
/**
 * pdf.js keeps text and form matrices as 32-bit floats; pdfminer reads the content stream's
 * decimals as doubles. A producer writes short decimals, so the shortest decimal that rounds to the
 * same 32-bit float is the number it wrote (when it wrote at most about seven digits).
 */
export function unfloat32(v: number): number {
  for (let p = 1; p <= 9; p++) { const d = Number(v.toPrecision(p)); if (Math.fround(d) === v) return d; }
  return v;
}
const matrixOf = (m: ArrayLike<number> | null | undefined): Matrix => {
  if (!m) return [...IDENTITY];
  const f32 = m instanceof Float32Array;
  return [m[0], m[1], m[2], m[3], m[4], m[5]].map(v => f32 ? unfloat32(Number(v)) : Number(v)) as Matrix;
};

let loaded: Promise<{ pdfjs: any; Data: unknown }> | null = null;
/** pdf.js's Node build and its worker module, imported once; its notices about rendering support are not printed. */
function pdfjsLib() {
  loaded ??= (async () => {
    const log = console.log, warn = console.warn;
    const quiet = (out: (...a: unknown[]) => void) => (...a: unknown[]) => { if (!(typeof a[0] === "string" && a[0].startsWith("Warning: "))) out(...a); };
    console.log = quiet(log); console.warn = quiet(warn);
    try {
      const pdfjs: any = await import("pdfjs-dist/legacy/build/pdf.mjs");
      // @ts-expect-error the worker module has no type declarations
      (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
      return { pdfjs, Data: binaryData(pdfjs) };
    } finally { console.log = log; console.warn = warn; }
  })();
  return loaded;
}

let packageRoot: string | undefined;
let dataRoot: string | null = null;
/** A bundle that ships pdf.js's cmaps/, standard_fonts/ and wasm/ folders names their parent here. */
export function setPdfjsDataRoot(root: string | null): void { dataRoot = root; }
/** One of pdfjs-dist's data files (a character map, a standard font, a decoder): the bundle's copy, or the installed package's. */
export function pdfjsAsset(dir: string, filename: string): Uint8Array {
  if (dataRoot) return new Uint8Array(fs.readFileSync(path.join(dataRoot, dir, filename)));
  packageRoot ??= path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
  return new Uint8Array(fs.readFileSync(path.join(packageRoot, dir, filename)));
}
const DATA_DIRS: Record<string, string> = { cMapUrl: "cmaps", standardFontDataUrl: "standard_fonts", wasmUrl: "wasm" };
/** pdf.js's binary-data reader, reading each file through pdfjsAsset; the URLs it is given are only names. */
function binaryData(_pdfjs: unknown): unknown {
  return class {
    constructor(_options: unknown) { /* the data files are found by name, not URL */ }
    async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
      const dir = DATA_DIRS[kind];
      if (!dir) throw new Error(`Not implemented: ${kind}`);
      try { return pdfjsAsset(dir, filename); }
      catch { throw new Error(`Unable to load ${kind === "cMapUrl" ? "CMap" : kind === "wasmUrl" ? "wasm" : "font"} data at: ${dir}/${filename}`); }
    }
  };
}

type Font = { name: string; descent: number; composite: boolean; fontMatrix: number[] };
type TextState = { font: Font | null; fontsize: number; charspace: number; wordspace: number; scaling: number; leading: number;
  rise: number; matrix: Matrix; linematrix: [number, number] };
const freshText = (): TextState => ({ font: null, fontsize: 0, charspace: 0, wordspace: 0, scaling: 100, leading: 0, rise: 0,
  matrix: [...IDENTITY], linematrix: [0, 0] });

/** One page as pdfminer lays it out: its characters outside forms, and its images at any depth. */
function interpret(ops: { fnArray: number[]; argsArray: any[] }, OPS: Record<string, number>, fontOf: (id: string) => Font, pageCtm: Matrix) {
  const chars: Char[] = [];
  let images = 0, depth = 0, ctm = pageCtm, ts = freshText();
  const stack: [Matrix, TextState, number][] = [];
  const show = (seq: unknown[]) => {
    const font = ts.font;
    if (!font) return;
    const matrix = mult(ts.matrix, ctm), fontsize = ts.fontsize, scaling = ts.scaling * 0.01;
    const charspace = ts.charspace * scaling, wordspace = font.composite ? 0 : ts.wordspace * scaling;
    const dxscale = 0.001 * fontsize * scaling, descent = font.descent * fontsize, rise = ts.rise;
    let [x, y] = ts.linematrix, needcharspace = false;
    for (const g of seq) {
      if (typeof g === "number") { x -= g * dxscale; needcharspace = true; continue; }
      if (!g || typeof g !== "object") continue;
      const glyph = g as { width: number; unicode: string; originalCharCode: number };
      if (needcharspace) x += charspace;
      const adv = (glyph.width ?? 0) * font.fontMatrix[0] * fontsize * scaling;
      if (!depth) {
        const [x0, y0, x1, y1] = applyRect(translate(matrix, x, y), [0, descent + rise, adv, descent + rise + fontsize]);
        chars.push({ x0, y0, x1, y1, text: glyph.unicode ?? "", font: font.name });
      }
      x += adv;
      if (glyph.originalCharCode === 32 && wordspace) x += wordspace;
      needcharspace = true;
    }
    ts.linematrix = [x, y];
  };
  const move = (tx: number, ty: number) => {
    const [a, b, c, d, e, f] = ts.matrix;
    ts.matrix = [a, b, c, d, tx * a + ty * c + e, tx * b + ty * d + f];
    ts.linematrix = [0, 0];
  };
  const imageOps = new Set(["paintImageXObject", "paintInlineImageXObject", "paintImageMaskXObject", "paintSolidColorImageMask"].map(n => OPS[n]));
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i], args = ops.argsArray[i] ?? [];
    switch (fn) {
      case OPS.save: stack.push([ctm, { ...ts }, depth]); break;
      case OPS.restore: { const s = stack.pop(); if (s) [ctm, ts] = [s[0], s[1]]; break; }
      case OPS.transform: ctm = mult(matrixOf(args), ctm); break;
      case OPS.paintFormXObjectBegin: stack.push([ctm, ts, depth]); ctm = mult(matrixOf(args[0]), ctm); ts = freshText(); depth++; break;
      case OPS.paintFormXObjectEnd: { const s = stack.pop(); if (s) [ctm, ts, depth] = s; break; }
      case OPS.beginText: ts.matrix = [...IDENTITY]; ts.linematrix = [0, 0]; break;
      case OPS.setFont: ts.font = fontOf(args[0]); ts.fontsize = Number(args[1]); break;
      case OPS.setCharSpacing: ts.charspace = Number(args[0]); break;
      case OPS.setWordSpacing: ts.wordspace = Number(args[0]); break;
      case OPS.setHScale: ts.scaling = Number(args[0]); break;
      case OPS.setLeading: ts.leading = -Number(args[0]); break;
      case OPS.setTextRise: ts.rise = Number(args[0]); break;
      case OPS.moveText: move(Number(args[0]), Number(args[1])); break;
      case OPS.setLeadingMoveText: move(Number(args[0]), Number(args[1])); ts.leading = Number(args[1]); break;
      case OPS.setTextMatrix: ts.matrix = matrixOf(Array.isArray(args[0]) || ArrayBuffer.isView(args[0]) ? args[0] : args); ts.linematrix = [0, 0]; break;
      case OPS.nextLine: { const [a, b, c, d, e, f] = ts.matrix; ts.matrix = [a, b, c, d, ts.leading * c + e, ts.leading * d + f]; ts.linematrix = [0, 0]; break; }
      case OPS.showText: case OPS.showSpacedText: show(args[0] ?? []); break;
      // pdf.js joins repeated images and runs of inline masks into one operation each.
      case OPS.paintImageXObjectRepeat: images += Math.floor((args[3]?.length ?? 2) / 2); break;
      case OPS.paintImageMaskXObjectRepeat: images += Math.floor((args[5]?.length ?? 2) / 2); break;
      case OPS.paintImageMaskXObjectGroup: images += args[0]?.length ?? 1; break;
      case OPS.paintInlineImageXObjectGroup: images += args[1]?.length ?? 1; break;
      default: if (imageOps.has(fn)) images++;
    }
  }
  return { chars, images };
}

/** pdfinterp.process_page's starting matrix for a page's rotation and box. */
function pageMatrix(rotate: number, [x0, y0, x1, y1]: Rect): Matrix {
  if (rotate === 90) return [0, -1, 1, 0, -y0, x1];
  if (rotate === 180) return [-1, 0, 0, -1, x1, y1];
  if (rotate === 270) return [0, 1, -1, 0, y1, -x0];
  return [1, 0, 0, 1, -x0, -y0];
}

export type PdfPage = { bbox: Rect; chars: Char[]; images: number };

/** Each page as pdfminer's interpreter would hand it to layout analysis. */
export async function readPdf(file: string, onPage: (page: PdfPage, n: number) => void): Promise<number> {
  const { pdfjs, Data } = await pdfjsLib();
  const bytes = new Uint8Array(fs.readFileSync(file)), descents = descriptorDescents(bytes);
  // The URLs only switch each kind of data on; BinaryDataFactory reads the files by name.
  const task = pdfjs.getDocument({ data: bytes, BinaryDataFactory: Data, cMapUrl: "cmaps/", cMapPacked: true,
    standardFontDataUrl: "standard_fonts/", wasmUrl: "wasm/", iccUrl: "iccs/", useSystemFonts: false, disableFontFace: true,
    fontExtraProperties: true, isEvalSupported: false, isOffscreenCanvasSupported: false, isImageDecoderSupported: false,
    useWorkerFetch: false, stopAtErrors: false, verbosity: 0 });
  try {
    const doc = await task.promise;
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const view = page.view.map(Number) as Rect, ctm = pageMatrix(page.rotate, view);
      const [bx0, by0, bx1, by1] = applyRect(ctm, view), bbox: Rect = [0, 0, Math.abs(bx0 - bx1), Math.abs(by0 - by1)];
      const ops = await page.getOperatorList({ annotationMode: pdfjs.AnnotationMode.DISABLE });
      const fonts = new Map<string, Font>();
      const fontOf = (id: string): Font => {
        let f = fonts.get(id);
        if (!f) {
          let raw: any = null;
          try { raw = page.commonObjs.has(id) ? page.commonObjs.get(id) : page.objs.get(id); } catch { raw = null; }
          // pdfminer's descent is the descriptor's, which pdf.js keeps only for fonts that are not TrueType.
          const own = !raw?.isType3Font && typeof raw?.name === "string" ? descents.get(raw.name) : undefined;
          const descent = typeof own === "number" ? own / 1000 : Number(raw?.descent);
          const matrix = raw?.fontMatrix && raw.fontMatrix.length >= 4 ? Array.from(raw.fontMatrix as ArrayLike<number>).map(Number) : [0.001, 0, 0, 0.001, 0, 0];
          f = { name: typeof raw?.name === "string" ? raw.name : "", descent: Number.isFinite(descent) ? -Math.abs(descent) : 0, composite: !!raw?.composite, fontMatrix: matrix };
          fonts.set(id, f);
        }
        return f;
      };
      onPage({ bbox, ...interpret(ops, pdfjs.OPS, fontOf, ctm) }, n);
      page.cleanup();
    }
    return doc.numPages;
  } finally {
    await task.destroy().catch(() => {});
  }
}

/**
 * parse_pdf: one block per text box, "page:N/block:M", run through the structure pass, with the
 * same warnings; page furniture and notes are found first (pdf-pages.ts), notes as "page:N/note:L".
 */
export async function parsePdf(file: string): Promise<ParsedDocument> {
  const segments: Segment[] = [], warnings: string[] = [], pages: PageBox[][] = [];
  try {
    await readPdf(file, ({ bbox, chars, images }, n) => {
      const boxes = pageBoxes(bbox, chars).filter(b => clean(b.text));
      pages.push(boxes);
      if (!boxes.length) warnings.push(`page ${n} has no extractable text; inspect it visually`);
      if (images) warnings.push(`page ${n} contains ${images} embedded image(s) that require human inspection`);
    });
  } catch (e) {
    throw new ReviewError(`cannot parse PDF ${path.basename(file)}: ${(e as Error)?.message ?? String(e)}`);
  }
  const pageLengths = pdfBlocks(pages).map(blocks => {
    blocks.forEach(b => segments.push(segment(segments.length + 1, b.locator, b.text, b.kind)));
    return blocks.reduce((sum, b) => sum + cpLength(b.text), 0);
  });
  if (!pageLengths.length) throw new ReviewError("PDF contains no pages");
  if (pageLengths.reduce((a, b) => a + b, 0) < Math.max(200, 40 * pageLengths.length)) {
    warnings.push("PDF extraction produced very little text; the document may be scanned");
  }
  return { format: "pdf", segments, warnings, page_count: pageLengths.length };
}

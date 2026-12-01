/**
 * The structure pass over a PDF's laid-out boxes (parsers.py's `_pdf_blocks`, the same rules in
 * both cores). pdfminer's layout (pdf-layout.ts) gives a box with a line break after every printed
 * line and no notion of headings; this makes each box running text, and marks a heading where the
 * page's typography shows one.
 *
 * - Lines are joined with a space; with nothing between two CJK characters (Han, kana), which do
 *   not space words; with nothing between two Hangul characters when the printed line does not
 *   end in a space (Korean breaks inside a word, and producers keep the space glyph where a line
 *   breaks between words); and with nothing after a hyphen between letters, the hyphen kept (a
 *   real hyphen and a hyphenation break look the same, so neither is removed). First, typography
 *   a model does not copy back is folded: no-break and fixed-width spaces (U+00A0, U+2000-200A,
 *   U+202F, U+205F) become a space, curly quotes straight ones, so an exact quote check holds
 *   a model's quote of them.
 * - A box is a heading when it has at most two lines and 150 characters, holds a letter, does not
 *   end in ".", "," or ";", and its commonest character height is at least 1 pt above its
 *   baseline, or nearly all its characters are bold and the document's are mostly not. The
 *   baseline is the commonest height of the box's commonest font when that font sets at least
 *   5% of the document's characters (a journal may set Latin text larger than Hangul, both
 *   body), else the document's commonest height (a font kept for headings is measured against
 *   the body). Heights are counted in tenths of a point; fonts by name without a subset prefix;
 *   bold is a font name with Bold, Black, Heavy, Semibold or Demi.
 * - A paragraph broken by a page: when a page's last block and the next page's first are neither
 *   headings, and the first ends (closing quotes and brackets aside) in a letter, a comma or a
 *   hyphen, the second is joined to it as lines are (Hangul with a space, as nothing marks a
 *   break inside a word there), and keeps the first one's place. A page
 *   number or running footer between them (ending in a digit, or a block of its own) stops it.
 * - With `typefaces` (articlereviewer's reading; Python had no such rule): a box is also a heading
 *   when nearly all of it is set in one font other than the document's commonest, a font that sets
 *   under a fifth of the text (an italic or small-caps heading face, not a second body face), at
 *   no less than the body's size; it must start with a capital, a digit or an uncased letter, not
 *   be a table or figure caption, and the box after it must not start in lower case (a word set
 *   in italics inside a sentence is a box of its own in many PDFs).
 */
import { foldTypography } from "./typography.ts";
import { cpLength, rstrip, strip } from "./compat/text.ts";
import type { PageBox } from "./pdf-layout.ts";
import { clean } from "./parsers.ts";

const CJK = /^[぀-ヿ㐀-䶿一-鿿豈-﫿]$/u;
const HANGUL = /^[\uac00-\ud7a3\u3130-\u318f]$/u;
const LETTER = /\p{L}/u;
const BOLD = /bold|black|heavy|semibold|demi/i;
const fold = foldTypography;
export const tenths = (height: number) => Math.floor(height * 10 + 0.5);
export const family = (font: string) => font.replace(/^[A-Z]{6}\+/, "");

/** A box's lines as running text. */
export function joinLines(raw: string): string {
  let out = "", spaced = false;
  for (const printed of fold(raw).split("\n")) {
    const line = strip(printed);
    if (!line) continue;
    if (out) {
      const tail = [...out], a = tail[tail.length - 1] ?? "", before = tail[tail.length - 2] ?? "", b = [...line][0] ?? "";
      const glue = (CJK.test(a) && CJK.test(b)) || (!spaced && HANGUL.test(a) && HANGUL.test(b))
        || (a === "-" && LETTER.test(before) && LETTER.test(b)) ? "" : " ";
      out += glue;
    }
    out += line;
    spaced = rstrip(printed).length < printed.length;
  }
  return clean(out);
}

/** The commonest key; a tie goes to the smaller key when `smaller`, else the larger. */
export function mode(counts: Map<number, number>, smaller: boolean): number | null {
  let best: number | null = null;
  for (const key of [...counts.keys()].sort((x, y) => x - y)) {
    const n = counts.get(key)!;
    if (best === null || n > counts.get(best)! || (n === counts.get(best)! && !smaller)) best = key;
  }
  return best;
}

export const tally = (glyphs: PageBox["glyphs"]) => {
  const counts = new Map<number, number>();
  for (const g of glyphs) { const k = tenths(g.height); counts.set(k, (counts.get(k) ?? 0) + 1); }
  return counts;
};

/** The commonest font of some glyphs; a tie goes to the name that sorts first. */
function commonestFont(glyphs: PageBox["glyphs"]): string | null {
  const counts = new Map<string, number>();
  for (const g of glyphs) { const f = family(g.font); counts.set(f, (counts.get(f) ?? 0) + 1); }
  let best: string | null = null;
  for (const f of [...counts.keys()].sort()) if (best === null || counts.get(f)! > counts.get(best)!) best = f;
  return best;
}

const CLOSERS = new Set([...")]}\"'”’»」』"]);
const CONTINUES = /^[\p{L},\-]$/u;

/** Whether a block's text stops mid-sentence. */
function continues(text: string): boolean {
  const chars = [...text];
  while (chars.length && CLOSERS.has(chars[chars.length - 1])) chars.pop();
  return chars.length > 0 && CONTINUES.test(chars[chars.length - 1]);
}

export type StructureOptions = { typefaces?: boolean };

/** Each page's boxes as blocks: their text and kind (`heading` or `page_block`); empty ones dropped. */
export function structurePages(pages: PageBox[][], options: StructureOptions = {}): { text: string; kind: string }[][] {
  const result = classify(pages, options);
  for (let n = 1; n < result.length; n++) {
    let k = n - 1;
    while (k >= 0 && !result[k].length) k--;
    const last = k >= 0 ? result[k][result[k].length - 1] : undefined, first = result[n][0];
    if (last && first && last.kind === "page_block" && first.kind === "page_block" && continues(last.text)) {
      last.text = joinLines(last.text + " \n" + first.text);
      result[n].shift();
    }
  }
  return result;
}

const CAPTION = /^(?:table|figure|fig\.?|tab\.?|표|그림)\s*[\dIVX]/i;
/** The first letter or digit of a text is not a lower-case letter. */
const opensUncased = (text: string) => { const c = [...text].find(ch => /[\p{L}\p{N}]/u.test(ch)); return !!c && !/\p{Ll}/u.test(c); };
const opensLower = (text: string) => { const c = [...text].find(ch => /[\p{L}\p{N}]/u.test(ch)); return !!c && /\p{Ll}/u.test(c); };

function classify(pages: PageBox[][], options: StructureOptions): { text: string; kind: string }[][] {
  const all = pages.flat().flatMap(b => b.glyphs);
  const body = mode(tally(all), true), bodyBold = all.filter(g => BOLD.test(g.font)).length;
  const bodyMostlyPlain = bodyBold * 2 < all.length;
  const byFont = new Map<string, PageBox["glyphs"]>();
  for (const g of all) { const f = family(g.font), list = byFont.get(f); if (list) list.push(g); else byFont.set(f, [g]); }
  const baseline = (font: string | null) => {
    const own = font === null ? undefined : byFont.get(font);
    return own && own.length * 20 >= all.length ? mode(tally(own), true) : body;
  };
  const main = commonestFont(all);
  const texts = pages.map(boxes => boxes.map(box => joinLines(box.text)));
  /** The text of the next non-empty box, on this page or a later one. */
  const after = (p: number, i: number) => {
    for (let q = p, j = i + 1; q < texts.length; q++, j = 0) for (; j < texts[q].length; j++) if (texts[q][j]) return texts[q][j];
    return "";
  };
  const typeface = (box: PageBox, text: string, size: number | null, p: number, i: number) => {
    if (!options.typefaces || body === null || size === null || size < body) return false;
    const font = commonestFont(box.glyphs), own = font === null ? [] : box.glyphs.filter(g => family(g.font) === font);
    return font !== null && font !== main && own.length * 10 >= box.glyphs.length * 9 && byFont.get(font)!.length * 5 < all.length
      && opensUncased(text) && !CAPTION.test(text) && !opensLower(after(p, i));
  };
  return pages.map((boxes, p) => boxes.map((box, i) => {
    const text = texts[p][i];
    const n = box.glyphs.length, bold = box.glyphs.filter(g => BOLD.test(g.font)).length;
    const size = mode(tally(box.glyphs), false);
    const base = baseline(commonestFont(box.glyphs));
    const heading = n > 0 && base !== null && size !== null && box.lines <= 2 && cpLength(text) <= 150
      && LETTER.test(text) && !/[.,;]$/.test(text)
      && (size >= base + 10 || (bold * 10 >= n * 9 && bodyMostlyPlain) || typeface(box, text, size, p, i));
    return { text, kind: heading ? "heading" : "page_block" };
  }).filter(b => b.text));
}

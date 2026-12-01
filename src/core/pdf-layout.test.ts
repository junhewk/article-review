/** Stage 7: pdfminer's layout analysis against pdfminer itself, on the same character boxes. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { oracle } from "./oracle.ts";
import { pageTexts, type Char, type Rect } from "./pdf-layout.ts";

/** mulberry32: the same pages on every run. */
function random(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = ["the", "of", "review", "claim", "evidence", "a", "patients", "were", "선행", "연구는", "결과", "(n = 12)", "fi", "—", "2.5%"];

/** Running text in columns, with headings, footnotes, page numbers, real or missing spaces. */
function prose(seed: number): { bbox: Rect; chars: Char[] } {
  const r = random(seed), bbox: Rect = [0, 0, 595 + r() * 20, 842 + r() * 20], chars: Char[] = [];
  const columns = 1 + Math.floor(r() * 3), gutter = 10 + r() * 30, margin = 40 + r() * 40;
  const width = (bbox[2] - 2 * margin - (columns - 1) * gutter) / columns;
  const spaces = r() < 0.5;
  for (let c = 0; c < columns; c++) {
    let y = bbox[3] - margin;
    const left = margin + c * (width + gutter);
    while (y > margin + 40) {
      const size = r() < 0.08 ? 14 + r() * 4 : r() < 0.1 ? 7 + r() : 9.5 + r();
      const lines = 1 + Math.floor(r() * 8);
      for (let l = 0; l < lines && y > margin + 40; l++) {
        let x = left + (l === 0 && r() < 0.3 ? 12 : 0);
        const end = left + width * (l === lines - 1 ? 0.3 + r() * 0.7 : 1);
        while (x < end) {
          const word = WORDS[Math.floor(r() * WORDS.length)];
          for (const ch of word) {
            const w = size * (ch.charCodeAt(0) > 0x3000 ? 0.95 : 0.35 + r() * 0.3);
            chars.push({ x0: x, y0: y - size * 0.22, x1: x + w, y1: y - size * 0.22 + size, text: ch });
            x += w + (r() < 0.05 ? r() * 0.4 : 0);
          }
          const gap = size * (0.2 + r() * 0.15);
          if (spaces) chars.push({ x0: x, y0: y - size * 0.22, x1: x + gap, y1: y - size * 0.22 + size, text: " " });
          x += gap;
        }
        y -= size * (1.15 + r() * 0.2);
      }
      y -= size * (r() < 0.5 ? 0.3 : 1.2 + r());
    }
  }
  chars.push({ x0: bbox[2] / 2, y0: margin / 2, x1: bbox[2] / 2 + 5, y1: margin / 2 + 9, text: String(seed % 10) });
  // Content order is not reading order: blocks can arrive in any order.
  if (r() < 0.4) {
    const cut = Math.floor(r() * chars.length);
    return { bbox, chars: [...chars.slice(cut), ...chars.slice(0, cut)] };
  }
  return { bbox, chars };
}

/** Characters anywhere: tables, overlaps, zero widths, the page edge and beyond, blank glyphs. */
function scatter(seed: number): { bbox: Rect; chars: Char[] } {
  const r = random(seed), bbox: Rect = [0, 0, 300 + r() * 300, 300 + r() * 500], chars: Char[] = [];
  const n = Math.floor(r() * 400);
  for (let i = 0; i < n; i++) {
    const size = 4 + r() * 16, x = -20 + r() * (bbox[2] + 40), y = -20 + r() * (bbox[3] + 40);
    const w = r() < 0.05 ? 0 : size * (0.2 + r() * 0.8);
    const text = r() < 0.1 ? " " : r() < 0.05 ? "" : WORDS[Math.floor(r() * WORDS.length)].slice(0, 1 + Math.floor(r() * 3));
    chars.push({ x0: x, y0: y, x1: x + w, y1: y + (r() < 0.03 ? 0 : size), text });
    // Runs: neighbours on one baseline, as a table cell or a line of a caption.
    for (let k = 0, run = Math.floor(r() * 12); k < run; k++) {
      const x0 = x + (k + 1) * w * (1 + r() * 0.5);
      chars.push({ x0, y0: y + r() * 0.5, x1: x0 + w, y1: y + size + r() * 0.5, text: "x" });
    }
  }
  return { bbox, chars };
}

/** creation_ids: pdfminer breaks equal-distance ties by id() (addresses), the port by creation order. */
const toCase = (p: { bbox: Rect; chars: Char[] }, creationIds = false) => ({ op: "pdf_layout", bbox: p.bbox, creation_ids: creationIds,
  chars: p.chars.map(c => ({ bbox: [c.x0, c.y0, c.x1, c.y1], text: c.text })) });

// pdfminer itself is slow on these pages (its box grouping is quadratic), beyond bun test's 5 s default.
const SLOW = { timeout: 300_000 };

test("pdfminer's layout analysis: running text in one to three columns", SLOW, () => {
  const pages = Array.from({ length: 60 }, (_, i) => prose(1000 + i));
  const expected = oracle(pages.map(p => toCase(p)));
  pages.forEach((p, i) => assert.deepEqual(pageTexts(p.bbox, p.chars), expected[i], `page seed ${1000 + i}`));
});

test("pdfminer's layout analysis: scattered characters, edges and degenerate boxes", SLOW, () => {
  const pages = Array.from({ length: 60 }, (_, i) => scatter(5000 + i));
  const fixed: { bbox: Rect; chars: Char[] }[] = [
    { bbox: [0, 0, 100, 100], chars: [] },
    { bbox: [0, 0, 100, 100], chars: [{ x0: 10, y0: 10, x1: 15, y1: 20, text: "a" }] },
    { bbox: [0, 0, 100, 100], chars: [{ x0: 10, y0: 10, x1: 15, y1: 20, text: " " }, { x0: 15, y0: 10, x1: 20, y1: 20, text: " " }] },
    { bbox: [0, 0, 100, 100], chars: [{ x0: 200, y0: 200, x1: 205, y1: 210, text: "o" }, { x0: 205, y0: 200, x1: 210, y1: 210, text: "u" }] },
    { bbox: [0, 0, 100, 100], chars: [{ x0: 10, y0: 10, x1: 10, y1: 20, text: "z" }, { x0: 10, y0: 10, x1: 10, y1: 20, text: "w" }] },
  ];
  const all = [...pages, ...fixed];
  // Scattered boxes often lie at equal distances, so these compare with pdfminer's ties broken as
  // the port breaks them; with id() as the tie-break the same boxes come back, ordered otherwise.
  const answers = oracle([...all.map(p => toCase(p, true)), ...all.map(p => toCase(p))]);
  const expected = answers.slice(0, all.length), byAddress = answers.slice(all.length);
  all.forEach((p, i) => {
    const got = pageTexts(p.bbox, p.chars);
    assert.deepEqual(got, expected[i], `case ${i}`);
    assert.deepEqual([...got].sort(), [...byAddress[i]].sort(), `case ${i}: the same boxes`);
  });
});

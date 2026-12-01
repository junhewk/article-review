/**
 * pdfminer.six's layout analysis (pdfminer/layout.py, 20260107) with the default LAParams, as
 * core/src/crp_core/parsers.py's parse_pdf uses it: characters into lines (group_objects), lines
 * into boxes (group_textlines), boxes ordered by hierarchical grouping (group_textboxes,
 * boxes_flow 0.5). detect_vertical is off, so every line is horizontal; all_texts is off, so text
 * inside form XObjects never reaches a page (the reader leaves it out).
 *
 * One difference is unavoidable: pdfminer breaks ties between equal box distances by id(), the
 * objects' memory addresses; here they break by creation order.
 */
import { isspace } from "./compat/text.ts";

const LINE_OVERLAP = 0.5, CHAR_MARGIN = 2.0, LINE_MARGIN = 0.5, WORD_MARGIN = 0.1, BOXES_FLOW = 0.5;

export type Rect = [number, number, number, number];
/** An LTChar as layout analysis sees it: its box and its text. */
export type Char = { x0: number; y0: number; x1: number; y1: number; text: string; font?: string };

let created = 0;
abstract class Component {
  x0 = Infinity; y0 = Infinity; x1 = -Infinity; y1 = -Infinity;
  /** Stands in for id() in the heap's tie-break. */
  readonly id = created++;
  get width() { return this.x1 - this.x0; }
  get height() { return this.y1 - this.y0; }
  isEmpty() { return this.width <= 0 || this.height <= 0; }
  isHoverlap(o: Box2) { return o.x0 <= this.x1 && this.x0 <= o.x1; }
  hdistance(o: Box2) { return this.isHoverlap(o) ? 0 : Math.min(Math.abs(this.x0 - o.x1), Math.abs(this.x1 - o.x0)); }
  isVoverlap(o: Box2) { return o.y0 <= this.y1 && this.y0 <= o.y1; }
  voverlap(o: Box2) { return this.isVoverlap(o) ? Math.min(Math.abs(this.y0 - o.y1), Math.abs(this.y1 - o.y0)) : 0; }
  protected expand(o: Box2) {
    this.x0 = Math.min(this.x0, o.x0); this.y0 = Math.min(this.y0, o.y0);
    this.x1 = Math.max(this.x1, o.x1); this.y1 = Math.max(this.y1, o.y1);
  }
}
type Box2 = { x0: number; y0: number; x1: number; y1: number; width: number; height: number };

class LTChar extends Component {
  constructor(c: Char) { super(); this.x0 = c.x0; this.y0 = c.y0; this.x1 = c.x1; this.y1 = c.y1; this.text = c.text; this.font = c.font ?? ""; }
  readonly text: string;
  readonly font: string;
}

/** LTTextLineHorizontal: characters, with LTAnno spaces between words and a final "\n". */
class Line extends Component {
  readonly objs: (LTChar | string)[] = [];
  private lastX1 = Infinity;
  add(c: LTChar) {
    const margin = WORD_MARGIN * Math.max(c.width, c.height);
    if (this.lastX1 < c.x0 - margin) this.objs.push(" ");
    this.lastX1 = c.x1;
    this.objs.push(c);
    this.expand(c);
  }
  text() { return this.objs.map(o => typeof o === "string" ? o : o.text).join(""); }
  override isEmpty() { return super.isEmpty() || isspace(this.text()); }
  analyze() { this.objs.push("\n"); }
  findNeighbors(plane: Plane<Line>, ratio: number): Line[] {
    const d = ratio * this.height;
    return [...plane.find([this.x0, this.y0 - d, this.x1, this.y1 + d])].filter(o =>
      Math.abs(o.height - this.height) <= d && (Math.abs(o.x0 - this.x0) <= d || Math.abs(o.x1 - this.x1) <= d
        || Math.abs((o.x0 + o.x1) / 2 - (this.x0 + this.x1) / 2) <= d));
  }
}

/** LTTextBoxHorizontal. */
class TextBox extends Component {
  readonly lines: Line[] = [];
  index = -1;
  add(line: Line) { this.lines.push(line); this.expand(line); }
  analyze() {
    for (const l of this.lines) l.analyze();
    stableSort(this.lines, l => -l.y1);
  }
  text() { return this.lines.map(l => l.text()).join(""); }
}

/** LTTextGroupLRTB. */
class Group extends Component {
  readonly objs: (TextBox | Group)[];
  constructor(objs: (TextBox | Group)[]) { super(); this.objs = objs; for (const o of objs) this.expand(o); }
  analyze() {
    for (const o of this.objs) o.analyze();
    stableSort(this.objs, o => (1 - BOXES_FLOW) * o.x0 - (1 + BOXES_FLOW) * (o.y0 + o.y1));
  }
}

function stableSort<T>(items: T[], key: (x: T) => number) {
  const keyed = items.map((x, i) => ({ x, k: key(x), i }));
  keyed.sort((a, b) => a.k < b.k ? -1 : a.k > b.k ? 1 : a.i - b.i);
  keyed.forEach((e, i) => { items[i] = e.x; });
}

/** Python's int() then floor division, as pdfminer's drange computes grid cells. */
const cell = (v: number) => Math.floor(Math.trunc(v) / 50);
function* drange(v0: number, v1: number): Generator<number> { for (let i = cell(v0), end = cell(v1 + 50); i < end; i++) yield i; }

/** pdfminer.utils.Plane with its 50-point grid, whose cell order decides find's order. */
class Plane<T extends Component> {
  private readonly seq: T[] = [];
  private readonly objs = new Set<T>();
  private readonly grid = new Map<string, T[]>();
  constructor(private readonly bbox: Rect) {}
  private *range([x0, y0, x1, y1]: Rect): Generator<string> {
    const [px0, py0, px1, py1] = this.bbox;
    if (x1 <= px0 || px1 <= x0 || y1 <= py0 || py1 <= y0) return;
    x0 = Math.max(px0, x0); y0 = Math.max(py0, y0); x1 = Math.min(px1, x1); y1 = Math.min(py1, y1);
    for (const gy of drange(y0, y1)) for (const gx of drange(x0, x1)) yield `${gx},${gy}`;
  }
  add(o: T) {
    for (const k of this.range([o.x0, o.y0, o.x1, o.y1])) {
      const r = this.grid.get(k);
      if (r) r.push(o); else this.grid.set(k, [o]);
    }
    this.seq.push(o); this.objs.add(o);
  }
  remove(o: T) {
    for (const k of this.range([o.x0, o.y0, o.x1, o.y1])) {
      const r = this.grid.get(k), i = r ? r.indexOf(o) : -1;
      if (i >= 0) r!.splice(i, 1);
    }
    this.objs.delete(o);
  }
  *[Symbol.iterator](): Generator<T> { for (const o of this.seq) if (this.objs.has(o)) yield o; }
  *find(bbox: Rect): Generator<T> {
    const [x0, y0, x1, y1] = bbox, done = new Set<T>();
    for (const k of this.range(bbox)) {
      for (const o of this.grid.get(k) ?? []) {
        if (done.has(o)) continue;
        done.add(o);
        if (o.x1 <= x0 || x1 <= o.x0 || o.y1 <= y0 || y1 <= o.y0) continue;
        yield o;
      }
    }
  }
}

function groupObjects(chars: LTChar[]): Line[] {
  const lines: Line[] = [];
  let obj0: LTChar | null = null, line: Line | null = null;
  for (const obj1 of chars) {
    if (obj0 !== null) {
      const halign = obj0.isVoverlap(obj1) && Math.min(obj0.height, obj1.height) * LINE_OVERLAP < obj0.voverlap(obj1)
        && obj0.hdistance(obj1) < Math.max(obj0.width, obj1.width) * CHAR_MARGIN;
      if (halign && line) line.add(obj1);
      else if (line) { lines.push(line); line = null; }
      else if (halign) { line = new Line(); line.add(obj0); line.add(obj1); }
      else { line = new Line(); line.add(obj0); lines.push(line); line = null; }
    }
    obj0 = obj1;
  }
  if (line === null) { line = new Line(); line.add(obj0!); }
  lines.push(line);
  return lines;
}

function groupTextlines(bbox: Rect, lines: Line[]): TextBox[] {
  const plane = new Plane<Line>(bbox);
  for (const l of lines) plane.add(l);
  const boxes = new Map<Line, TextBox>();
  for (const line of lines) {
    const members: Line[] = [line];
    for (const obj1 of line.findNeighbors(plane, LINE_MARGIN)) {
      members.push(obj1);
      const had = boxes.get(obj1);
      if (had) { members.push(...had.lines); boxes.delete(obj1); }
    }
    const box = new TextBox();
    for (const obj of new Set(members)) { box.add(obj); boxes.set(obj, box); }
  }
  const out: TextBox[] = [], done = new Set<TextBox>();
  for (const line of lines) {
    const box = boxes.get(line);
    if (!box || done.has(box)) continue;
    done.add(box);
    if (!box.isEmpty()) out.push(box);
  }
  return out;
}

type Element = TextBox | Group;
type Entry = { skip: boolean; d: number; a: Element; b: Element };
const before = (x: Entry, y: Entry) => x.skip !== y.skip ? !x.skip : x.d !== y.d ? x.d < y.d : x.a.id !== y.a.id ? x.a.id < y.a.id : x.b.id < y.b.id;

/** heapq over (skip_isany, dist, id1, id2). */
class Heap {
  private readonly h: Entry[] = [];
  get size() { return this.h.length; }
  push(e: Entry) {
    const h = this.h; h.push(e);
    for (let i = h.length - 1; i > 0;) { const p = (i - 1) >> 1; if (!before(h[i], h[p])) break; [h[i], h[p]] = [h[p], h[i]]; i = p; }
  }
  pop(): Entry {
    const h = this.h, top = h[0], last = h.pop()!;
    if (h.length) {
      h[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < h.length && before(h[l], h[m])) m = l;
        if (r < h.length && before(h[r], h[m])) m = r;
        if (m === i) break;
        [h[i], h[m]] = [h[m], h[i]]; i = m;
      }
    }
    return top;
  }
}

function groupTextboxes(bbox: Rect, boxes: TextBox[]): Element[] {
  const plane = new Plane<Element>(bbox);
  const dist = (a: Element, b: Element) => {
    const x0 = Math.min(a.x0, b.x0), y0 = Math.min(a.y0, b.y0), x1 = Math.max(a.x1, b.x1), y1 = Math.max(a.y1, b.y1);
    return (x1 - x0) * (y1 - y0) - a.width * a.height - b.width * b.height;
  };
  const isany = (a: Element, b: Element) => {
    const r: Rect = [Math.min(a.x0, b.x0), Math.min(a.y0, b.y0), Math.max(a.x1, b.x1), Math.max(a.y1, b.y1)];
    for (const o of plane.find(r)) if (o !== a && o !== b) return true;
    return false;
  };
  const heap = new Heap();
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) heap.push({ skip: false, d: dist(boxes[i], boxes[j]), a: boxes[i], b: boxes[j] });
  for (const b of boxes) plane.add(b);
  const done = new Set<number>();
  while (heap.size) {
    const e = heap.pop();
    if (done.has(e.a.id) || done.has(e.b.id)) continue;
    if (!e.skip && isany(e.a, e.b)) { heap.push({ ...e, skip: true }); continue; }
    const group = new Group([e.a, e.b]);
    plane.remove(e.a); plane.remove(e.b);
    done.add(e.a.id); done.add(e.b.id);
    for (const other of [...plane]) heap.push({ skip: false, d: dist(group, other), a: group, b: other });
    plane.add(group);
  }
  return [...plane];
}

/**
 * LTPage.analyze over one page's characters (in content order), then the text of each
 * LTTextContainer in the page's final order: the ordered boxes, then the empty lines.
 */
/**
 * A laid-out box: its text as pdfminer gives it, its line count, and each visible character's height
 * and font. `chars` spells the text out (each character or inserted space, with its printed line, and
 * for a character its height and bottom edge), for the passes that read typography inside a line.
 */
export type PageBox = { text: string; lines: number; glyphs: { height: number; font: string }[]; chars?: PdfChar[] };
export type PdfChar = { text: string; line: number; height?: number; y0?: number };

export function pageTexts(bbox: Rect, chars: Char[]): string[] {
  return pageBoxes(bbox, chars).map(b => b.text);
}

/** pageTexts with what the structure pass (pdf-structure.ts) reads: the boxes, then the empty lines. */
export function pageBoxes(bbox: Rect, chars: Char[]): PageBox[] {
  if (!chars.length) return [];
  const lines = groupObjects(chars.map(c => new LTChar(c)));
  const empties = lines.filter(l => l.isEmpty()), kept = lines.filter(l => !l.isEmpty());
  for (const l of empties) l.analyze();
  const boxes = groupTextlines(bbox, kept);
  let index = 0;
  const assign = (o: Element) => { if (o instanceof TextBox) o.index = index++; else for (const x of o.objs) assign(x); };
  for (const g of groupTextboxes(bbox, boxes)) { g.analyze(); assign(g); }
  stableSort(boxes, b => b.index);
  const glyphs = (lines: Line[]) => lines.flatMap(l => l.objs.filter((o): o is LTChar => typeof o !== "string" && !isspace(o.text))
    .map(o => ({ height: o.height, font: o.font })));
  const spelled = (lines: Line[]): PdfChar[] => lines.flatMap((l, line) => l.objs.map(o => typeof o === "string" ? { text: o, line }
    : { text: o.text, line, height: o.height, y0: o.y0 }));
  return [...boxes.map(b => ({ text: b.text(), lines: b.lines.length, glyphs: glyphs(b.lines), chars: spelled(b.lines) })),
    ...empties.map(l => ({ text: l.text(), lines: 1, glyphs: glyphs([l]), chars: spelled([l]) }))];
}

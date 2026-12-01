/**
 * Tool-parameter schemas shared by the kernels, the check every tool input goes through, and the
 * abstract/body view of a document's blocks. Schemas are a JSON Schema subset (object, array,
 * string with length and enum); objects allow exactly their declared fields.
 */
import { ReviewError } from "./errors.ts";
import { casefold, cpLength, strip } from "./compat/text.ts";
import { get, need } from "./python-values.ts";

type Obj = Record<string, any>;
type Schema = Obj;

export const obj = (properties: Obj, required?: string[]): Schema =>
  ({ type: "object", properties, required: required ?? Object.keys(properties), additionalProperties: false });
export const TEXT = { type: "string", minLength: 1, maxLength: 4000 };
export const IDENT = { type: "string", minLength: 1, maxLength: 80 };
export const array = (item: Schema, maximum = 12): Schema => ({ type: "array", items: item, maxItems: maximum });
export const enumOf = (...items: string[]): Schema => ({ type: "string", enum: items });

export const QUOTE = obj({ blockId: IDENT, quote: TEXT });

const isDict = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);

export function checkValue(value: unknown, schema: Schema): void {
  const kind = schema.type;
  if (kind === "object") {
    const keys = new Set(isDict(value) ? Object.keys(value) : []), expected = Object.keys(schema.properties);
    if (!isDict(value) || keys.size !== expected.length || expected.some(k => !keys.has(k))) throw new ReviewError("Unexpected tool fields");
    for (const [key, child] of Object.entries(schema.properties)) checkValue(value[key], child as Schema);
  } else if (kind === "array") {
    if (!Array.isArray(value) || value.length > schema.maxItems) throw new ReviewError("Tool array too large");
    for (const item of value) checkValue(item, schema.items);
  } else if (kind === "string") {
    if (typeof value !== "string" || (!strip(value) && get(schema, "minLength", 1) > 0) || cpLength(value) > get(schema, "maxLength", 4000)) {
      throw new ReviewError("Missing or oversized text");
    }
    if (Object.hasOwn(schema, "enum") && !schema.enum.includes(value)) throw new ReviewError("Unknown tool value");
  }
}

const ABSTRACT = ["abstract", "초록", "국문초록", "국문 초록", "요약"];
const INTRODUCTION = ["introduction", "서론", "i. 서론", "1. 서론", "i. introduction", "1. introduction"];

/** The document's blocks with their section: an abstract runs from its heading to the next native heading. */
export function blocks(document: Obj): Obj[] {
  const rows: Obj[] = [];
  let section = "body";
  for (const block of need(document, "segments")) {
    const text = need(block, "text");
    const heading = strip(casefold(strip(text)), ".: ");
    if (ABSTRACT.includes(heading)) section = "abstract";
    // An abstract ends at the next native heading, whatever the author calls the body.
    // Requiring the word "Introduction" classified Background/Methods and every later
    // passage as abstract. Keep the unstyled introduction labels as well.
    else if (block.kind === "heading" || INTRODUCTION.includes(heading)) section = "body";
    rows.push({ id: need(block, "segment_id"), locator: need(block, "locator"), kind: need(block, "kind"), section, text });
  }
  return rows;
}

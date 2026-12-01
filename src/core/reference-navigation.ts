/** core/src/crp_core/reference_navigation.py: bounded literal source navigation, not semantic ranking or review. */
import { ReviewError } from "./errors.ts";
import { casefold, cpSlice } from "./compat/text.ts";
import { IDENT, TEXT, obj } from "./web-review.ts";
import { fresh, get, iter, need, substring } from "./python-values.ts";

type Obj = Record<string, any>;

export function tools(): Obj[] {
  return [
    { name: "reference_tables", description: "List registered table blocks, not rows. "
      + "Includes exact previews and cursors; not reading credit.",
    parameters: obj({ sourceId: IDENT, after: { type: "integer", minimum: 0 } }) },
    { name: "search_reference_page", description: "Page all literal block matches. "
      + "Follow nextAction when results remain. Previews are not read evidence.",
    parameters: obj({ sourceId: IDENT, query: TEXT, after: { type: "integer", minimum: 0 } }) },
  ].map(t => fresh(t));
}

/** str.casefold() on a value that must be a str. */
function folded(v: unknown): string {
  if (typeof v !== "string") throw new TypeError(`'${v === null ? "NoneType" : typeof v}' object has no attribute 'casefold'`);
  return casefold(v);
}

export function navigate(source: Obj, name: unknown, params: Obj): Obj {
  const after = need(params, "after");
  if (typeof after !== "number" || !Number.isInteger(after) || after < 0) throw new ReviewError("Invalid source navigation cursor");
  const tables = name === "reference_tables";
  const blocks: Obj[] = iter(need(source, "blocks"));
  const rows = tables ? blocks.filter(b => get(b, "kind") === "table")
    : blocks.filter(b => substring(folded(need(b, "text")), folded(need(params, "query"))));
  const size = tables ? 20 : 30, end = after + size;
  const result: Obj = { blocks: rows.slice(after, end).map(b => ({ ...b, text: cpSlice(need(b, "text"), 0, 300) })),
    total: rows.length, next: end < rows.length ? end : null, readCredit: false };
  result.nextAction = result.next !== null
    ? { tool: name, arguments: { sourceId: need(source, "id"), ...(tables ? {} : { query: params.query }), after: end } }
    : null;
  return result;
}

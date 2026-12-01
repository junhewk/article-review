/** Shared pieces of the plugin's tool hosts: errors, schema checks, private files and the module shape. */
import fs from "node:fs";

export type Obj = Record<string, any>;
export type Tool = { name: string; description: string; inputSchema: Obj };

/** A group of MCP tools the server routes to. `key` names the folder whose calls must run in order. */
export interface Module {
  tools(): Tool[];
  call(name: string, args: Obj): Promise<Obj>;
  key?(args: Obj): string | null;
}

/** A rejected call, returned to the agent as an MCP tool error. Nothing ends: the agent may fix and repeat it. */
export class ToolError extends Error {
  readonly payload: Obj;
  constructor(message: string, details: Obj = {}) { super(message); this.name = "ToolError"; this.payload = { error: message, ...details }; }
}

/** The JSON Schema subset the kernels' tool parameters use, with the failing path in the message. */
export function schemaProblem(value: unknown, schema: Obj, at = "$"): string | null {
  const types: string[] = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (value === null) return types.includes("null") ? null : `${at}: null is not allowed`;
  if (types.includes("object")) {
    if (typeof value !== "object" || Array.isArray(value)) return `${at}: expected an object`;
    const keys = Object.keys(value as Obj), allowed = Object.keys(schema.properties ?? {});
    const extra = keys.find(k => !allowed.includes(k));
    if (extra && schema.additionalProperties === false) return `${at}.${extra}: unexpected field`;
    const missing = (schema.required ?? []).find((k: string) => !keys.includes(k));
    if (missing) return `${at}.${missing}: required field missing`;
    for (const [key, child] of Object.entries(schema.properties ?? {})) {
      if (!keys.includes(key)) continue;
      const problem = schemaProblem((value as Obj)[key], child as Obj, `${at}.${key}`);
      if (problem) return problem;
    }
    return null;
  }
  if (types.includes("array")) {
    if (!Array.isArray(value)) return `${at}: expected an array`;
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return `${at}: at most ${schema.maxItems} items`;
    for (const [i, item] of value.entries()) { const problem = schemaProblem(item, schema.items, `${at}[${i}]`); if (problem) return problem; }
    return null;
  }
  if (types.includes("string")) {
    if (typeof value !== "string") return `${at}: expected a string`;
    const length = [...value].length;
    // The kernels treat whitespace-only text as missing.
    if ((schema.minLength ?? 0) > 0 && !value.trim()) return `${at}: text is empty`;
    if (schema.maxLength !== undefined && length > schema.maxLength) return `${at}: at most ${schema.maxLength} characters (got ${length})`;
    if (schema.enum && !schema.enum.includes(value)) return `${at}: one of ${schema.enum.join(", ")}`;
    return null;
  }
  if (types.includes("integer")) {
    if (!Number.isSafeInteger(value)) return `${at}: expected an integer`;
    if (schema.minimum !== undefined && (value as number) < schema.minimum) return `${at}: at least ${schema.minimum}`;
    if (schema.maximum !== undefined && (value as number) > schema.maximum) return `${at}: at most ${schema.maximum}`;
    return null;
  }
  if (types.includes("boolean")) return typeof value === "boolean" ? null : `${at}: expected true or false`;
  return `${at}: unsupported value`;
}

export const now = () => new Date().toISOString();

/** Owner-only, replaced whole: a reader never sees half a file. */
export function writePrivate(file: string, text: string): void {
  fs.writeFileSync(file + ".tmp", text, { mode: 0o600 });
  fs.renameSync(file + ".tmp", file);
}
export const writeJson = (file: string, value: unknown) => writePrivate(file, JSON.stringify(value, null, 2) + "\n");
export const readJson = (file: string): any => JSON.parse(fs.readFileSync(file, "utf8"));

export const message = (error: unknown) => error instanceof Error ? error.message : String(error);
export const LANGUAGE = { type: "string", enum: ["ko", "en"], description: "Language of the summaries, reports and model-written prose: en (the default), or ko when the user writes in Korean or asks for Korean. Quotations stay in the source's language." };
export const DIR = (description: string) => ({ type: "string", minLength: 1, maxLength: 4096, description });

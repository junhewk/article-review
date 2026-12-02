/**
 * docs/tools.md, written from the server's own tool list (scripts/tools-doc.mts), for MCP clients
 * that do not read the skills. release.test.ts checks the file is current.
 */
import type { Obj, Tool } from "./common.ts";

const GROUPS: Array<[string, (name: string) => boolean]> = [
  ["Source", n => n === "open_source" || n.startsWith("source_")],
  ["Argument draft", n => n.startsWith("draft_")],
  ["Section and methodology review", n => n === "section_start" || n === "methodology_start" || n.startsWith("review_")],
  ["References", n => n.startsWith("references_")],
  ["Citation check", n => n.startsWith("citations_")],
  ["Numbers check", n => n.startsWith("numbers_")],
  ["Reporting checklists", n => n.startsWith("checklist_")],
];

const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();

function typeOf(schema: Obj): string {
  const types: string[] = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (schema.enum) return `one of ${schema.enum.map((v: unknown) => `\`${v}\``).join(", ")}`;
  if (types.includes("array")) return `list of ${schema.items ? typeOf(schema.items) : "values"}`;
  if (types.includes("object") && schema.properties) return `object (${Object.keys(schema.properties).map(k => `\`${k}\``).join(", ")})`;
  return types.map(t => t === "null" ? "null" : t).join(" or ");
}

function parameters(tool: Tool): string[] {
  const properties: Obj = tool.inputSchema.properties ?? {}, required: string[] = tool.inputSchema.required ?? [];
  const names = Object.keys(properties);
  if (!names.length) return ["No parameters.", ""];
  return ["| Parameter | Type | Required | Description |", "| --- | --- | --- | --- |",
    ...names.map(name => `| \`${name}\` | ${cell(typeOf(properties[name]))} | ${required.includes(name) ? "yes" : ""} | ${cell(properties[name].description ?? "")} |`), ""];
}

export function toolsMarkdown(tools: Tool[]): string {
  const out = ["# Tools", "",
    "The article-review MCP server's tools, written from the server itself (`corepack pnpm docs:tools`). Agents that read the",
    "skills in `plugins/article-review/skills/` get the workflows there; this list is for other MCP clients.", ""];
  const placed = new Set<string>();
  for (const [title, member] of GROUPS) {
    const group = tools.filter(t => member(t.name));
    if (!group.length) continue;
    out.push(`## ${title}`, "");
    for (const tool of group) {
      placed.add(tool.name);
      out.push(`### \`${tool.name}\``, "", cell(tool.description), "", ...parameters(tool));
    }
  }
  const rest = tools.filter(t => !placed.has(t.name));
  if (rest.length) throw new Error(`tools-doc: no group for ${rest.map(t => t.name).join(", ")}`);
  return out.join("\n");
}

/**
 * The plugin's MCP server over stdio (newline-delimited JSON-RPC), bundled with the kernels into
 * server/articlereviewer.mjs (the articlereviewer command's `mcp`) by scripts/build.mts. pdf.js's data files and the review skills'
 * texts ship beside the bundle. No model is called; the only network use is the reference checks' fixed
 * scholarly APIs (network.ts).
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { configureResources } from "../core/assets.ts";
import { setPdfjsDataRoot } from "../core/pdf.ts";
import { ToolError, message } from "./common.ts";
import { SERVER_NAME, SERVER_VERSION, Server } from "./server.ts";
import { restrictNetwork } from "./network.ts";

const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const INSTRUCTIONS = "Source-linked reading of a local scholarly article. Start with open_source, then use a module's tools "
  + "with the returned work_dir; each module has a skill describing its workflow. Results are drafts and proposals for the "
  + "person using them: nothing certifies or corrects the article's logic or science.";

/** A bundle ships pdf.js's data folders and the skills' texts beside it. */
export function useBundledData(dir: string): { pdfjs: boolean; resources: boolean } {
  const pdfjs = fs.existsSync(path.join(dir, "pdfjs-dist", "cmaps"));
  if (pdfjs) setPdfjsDataRoot(path.join(dir, "pdfjs-dist"));
  const resources = fs.existsSync(path.join(dir, "resources", "skills"));
  if (resources) configureResources(path.join(dir, "resources"));
  return { pdfjs, resources };
}

type Message = { jsonrpc?: string; id?: string | number | null; method?: string; params?: any };

export async function handle(server: Server, request: Message): Promise<object | null> {
  const { id, method, params } = request;
  if (id === undefined || method?.startsWith("notifications/")) return null;
  if (method === "initialize") {
    const asked = params?.protocolVersion;
    return { jsonrpc: "2.0", id, result: { protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
      capabilities: { tools: {} }, serverInfo: { name: SERVER_NAME, version: SERVER_VERSION }, instructions: INSTRUCTIONS } };
  }
  if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
  if (method === "tools/list") return { jsonrpc: "2.0", id, result: { tools: server.tools() } };
  if (method === "tools/call") {
    try {
      const result = await server.call(params?.name, params?.arguments ?? {});
      return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(result) }] } };
    } catch (error) {
      const payload = error instanceof ToolError ? error.payload : { error: message(error) };
      return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(payload) }], isError: true } };
    }
  }
  return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
}

/** Serve MCP on stdin/stdout until stdin closes. */
export function serve(): Promise<void> {
  useBundledData(path.dirname(fileURLToPath(import.meta.url)));
  restrictNetwork();
  const server = new Server();
  const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  let pending = Promise.resolve();
  lines.on("line", line => {
    if (!line.trim()) return;
    pending = pending.then(async () => {
      let request: Message;
      try { request = JSON.parse(line); }
      catch {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n");
        return;
      }
      const response = await handle(server, request);
      if (response) process.stdout.write(JSON.stringify(response) + "\n");
    }).catch(error => { process.stderr.write(`${SERVER_NAME}: ${error instanceof Error ? error.stack : String(error)}\n`); });
  });
  return new Promise(resolve => lines.on("close", () => { pending.finally(() => resolve()); }));
}

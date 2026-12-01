/**
 * The argument-draft plugin's MCP server over stdio (newline-delimited JSON-RPC). It is bundled with
 * the core into plugins/argument-draft/server/ by scripts/plugin/build-argument-draft.mts.
 *
 * pdf.js's data files ship beside the bundle; the PDF reader is pointed at them (setPdfjsDataRoot). The process makes no network request.
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { setPdfjsDataRoot } from "../core/pdf.ts";
import { ArgumentDraftHost, DraftToolError } from "./argument-draft-host.ts";

const VERSION = "0.1.0";
const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const INSTRUCTIONS = "Provisional, source-linked argument drafts. Use the argument-draft skill: start_draft, read the source "
  + "with read_group, then submit_backbone (a later submission replaces the saved views). Nothing certifies or corrects the logic.";

/** A bundle ships pdf.js's data folders under pdfjs-dist/ beside it; returns whether they were found. */
export function registerBundledPdfAssets(dir: string): boolean {
  const root = path.join(dir, "pdfjs-dist");
  if (!fs.existsSync(path.join(root, "cmaps"))) return false;
  setPdfjsDataRoot(root);
  return true;
}

type Message = { jsonrpc?: string; id?: string | number | null; method?: string; params?: any };

export async function handle(host: ArgumentDraftHost, message: Message): Promise<object | null> {
  const { id, method, params } = message;
  if (id === undefined || method?.startsWith("notifications/")) return null;
  if (method === "initialize") {
    const asked = params?.protocolVersion;
    return { jsonrpc: "2.0", id, result: { protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
      capabilities: { tools: {} }, serverInfo: { name: "argument-draft", version: VERSION }, instructions: INSTRUCTIONS } };
  }
  if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
  if (method === "tools/list") return { jsonrpc: "2.0", id, result: { tools: host.tools() } };
  if (method === "tools/call") {
    try {
      const result = await host.call(params?.name, params?.arguments ?? {});
      return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(result) }] } };
    } catch (error) {
      const payload = error instanceof DraftToolError ? error.payload : { error: error instanceof Error ? error.message : String(error) };
      return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(payload) }], isError: true } };
    }
  }
  return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
}

function main() {
  registerBundledPdfAssets(path.dirname(fileURLToPath(import.meta.url)));
  globalThis.fetch = async () => { throw new Error("Network access is disabled in the argument-draft server"); };
  const host = new ArgumentDraftHost();
  const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  let pending = Promise.resolve();
  lines.on("line", line => {
    if (!line.trim()) return;
    pending = pending.then(async () => {
      let message: Message;
      try { message = JSON.parse(line); }
      catch (error) {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n");
        return;
      }
      const response = await handle(host, message);
      if (response) process.stdout.write(JSON.stringify(response) + "\n");
    }).catch(error => { process.stderr.write(`argument-draft: ${error instanceof Error ? error.stack : String(error)}\n`); });
  });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) main();

/**
 * Build the argument-draft plugin's MCP server:
 *   node --import tsx scripts/plugin/build-argument-draft.mts
 *
 * Bundles src/plugin/argument-draft-mcp.ts with the core into one ES module under
 * plugins/argument-draft/server/, beside pdf.js's data files (character maps, standard fonts, wasm
 * decoders), so the plugin runs on plain Node 22 with no install step. The bundle is a build output:
 * rebuild it after a core change. The scan below fails the build on internal addresses or local paths.
 */
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";

const repo = path.resolve(import.meta.dirname, "..", "..");
const plugin = path.join(repo, "plugins", "argument-draft");
const out = path.join(plugin, "server");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const result = await build({
  entryPoints: [path.join(repo, "src", "plugin", "argument-draft-mcp.ts")],
  outfile: path.join(out, "argument-draft-mcp.mjs"),
  bundle: true, platform: "node", format: "esm", target: "node22", legalComments: "eof", metafile: true,
  // pdf.js reaches for an optional native canvas only when rendering; text extraction never loads it.
  external: ["@napi-rs/canvas", "canvas"],
  banner: { js: "import { createRequire as __argumentDraftRequire } from \"node:module\"; const require = __argumentDraftRequire(import.meta.url);" },
});

const pdfjs = path.dirname(path.join(repo, "node_modules", "pdfjs-dist", "package.json"));
for (const dir of ["cmaps", "standard_fonts", "wasm"]) fs.cpSync(path.join(pdfjs, dir), path.join(out, "pdfjs-dist", dir), { recursive: true });
fs.copyFileSync(path.join(pdfjs, "LICENSE"), path.join(out, "pdfjs-dist", "LICENSE"));

const inputs = Object.keys(result.metafile.inputs);
const packages = [...new Set(inputs.flatMap(file => {
  const match = /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(file);
  return match ? [match[1]] : [];
}))].sort();
// The server parses and checks; it must not carry the pi agent, a model provider SDK or an HTTP client.
const denied = packages.filter(name => /^@earendil-works\/|^@anthropic-ai\/|^openai$|^@google\/|^@mistralai\/|^undici$|^axios$|^node-fetch$/.test(name));
if (denied.length) throw new Error(`the plugin bundle must not include ${denied.join(", ")}`);
const forbidden: Array<[string, RegExp]> = [
  ["private-network address", /\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b/],
  ["local home path", /\/Users\/[a-z][\w-]*\/|\/home\/[a-z][\w-]*\//],
];
// A maintainer's own host names stay out of this public file: one regular expression per line in
// the untracked .private-patterns file (or ARTICLEREVIEWER_PRIVATE_PATTERNS, newline-separated).
const privateFile = path.join(repo, ".private-patterns");
const privateLines = [process.env.ARTICLEREVIEWER_PRIVATE_PATTERNS ?? "", fs.existsSync(privateFile) ? fs.readFileSync(privateFile, "utf8") : ""]
  .join("\n").split("\n").map(line => line.trim()).filter(line => line && !line.startsWith("#"));
for (const line of privateLines) forbidden.push(["private pattern", new RegExp(line, "i")]);
const bundle = fs.readFileSync(path.join(out, "argument-draft-mcp.mjs"), "utf8");
for (const [what, pattern] of forbidden) if (pattern.test(bundle)) throw new Error(`the plugin bundle contains a ${what}`);
const size = (fs.statSync(path.join(out, "argument-draft-mcp.mjs")).size / 1e6).toFixed(1);
console.log(JSON.stringify({ bundle: path.relative(repo, path.join(out, "argument-draft-mcp.mjs")), megabytes: Number(size),
  coreModules: inputs.filter(file => file.startsWith("src/core/")).length, packages }));

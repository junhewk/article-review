/**
 * Build the plugin's MCP server:  corepack pnpm build  (node --import tsx scripts/build.mts)
 *
 * Bundles the articlereviewer command (src/plugin/cli.ts: mcp, connect, remove) with the kernels into one
 * ES module, server/articlereviewer.mjs,
 * beside pdf.js's data files (character maps, standard fonts, wasm decoders), the review skills'
 * texts (resources/) and the bundled packages' licences, so the plugin runs on plain Node 22 with no
 * install step. server/ is a build output: rebuild it after a change. The scan below fails the build
 * on private-network addresses, local home paths, or a maintainer's own patterns.
 */
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";

const repo = path.resolve(import.meta.dirname, "..");
const out = path.join(repo, "server");
const entry = "articlereviewer.mjs";
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const result = await build({
  entryPoints: [path.join(repo, "src", "plugin", "cli.ts")],
  outfile: path.join(out, entry),
  bundle: true, platform: "node", format: "esm", target: "node22", legalComments: "eof", metafile: true,
  // pdf.js reaches for an optional native canvas only when rendering; text extraction never loads it.
  external: ["@napi-rs/canvas", "canvas"],
  banner: { js: "#!/usr/bin/env node\nimport { createRequire as __articlereviewerRequire } from \"node:module\"; const require = __articlereviewerRequire(import.meta.url);" },
});

fs.chmodSync(path.join(out, entry), 0o755);
const modules = path.join(repo, "node_modules");
const pdfjs = path.dirname(path.join(modules, "pdfjs-dist", "package.json"));
for (const dir of ["cmaps", "standard_fonts", "wasm"]) fs.cpSync(path.join(pdfjs, dir), path.join(out, "pdfjs-dist", dir), { recursive: true });
fs.cpSync(path.join(repo, "src", "core", "resources"), path.join(out, "resources"), { recursive: true });

const inputs = Object.keys(result.metafile.inputs);
const packages = [...new Set(inputs.flatMap(file => {
  const match = /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(file);
  return match ? [match[1]] : [];
}))].sort();
// The server parses and checks; it must not carry an agent runtime, a model provider SDK or an HTTP client.
const denied = packages.filter(name => /^@earendil-works\/|^@anthropic-ai\/|^openai$|^@google\/|^@mistralai\/|^undici$|^axios$|^node-fetch$/.test(name));
if (denied.length) throw new Error(`the plugin bundle must not include ${denied.join(", ")}`);

// Each bundled package's licence text, found through pnpm's store layout.
const licences: string[] = [];
for (const name of packages) {
  const file = inputs.find(input => input.includes(`node_modules/${name}/`))!;
  const root = path.join(repo, file.slice(0, file.indexOf(`node_modules/${name}/`) + `node_modules/${name}`.length));
  const meta = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const licence = fs.readdirSync(root).find(f => /^licen[cs]e/i.test(f));
  licences.push(`## ${name} ${meta.version} (${meta.license})\n\n${licence ? fs.readFileSync(path.join(root, licence), "utf8").trim() : "(no licence file in the package)"}\n`);
}
fs.writeFileSync(path.join(out, "THIRD_PARTY_LICENSES.md"),
  "# Bundled third-party packages\n\nserver/articlereviewer.mjs and server/pdfjs-dist/ include the following packages.\n\n" + licences.join("\n"));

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
const scanned = [path.join(out, entry), ...fs.readdirSync(path.join(out, "resources"), { recursive: true, withFileTypes: true })
  .filter(d => d.isFile()).map(d => path.join(d.parentPath, d.name))];
for (const file of scanned) {
  const text = fs.readFileSync(file, "utf8");
  for (const [what, pattern] of forbidden) if (pattern.test(text)) throw new Error(`${path.relative(repo, file)} contains a ${what}`);
}
const size = (fs.statSync(path.join(out, entry)).size / 1e6).toFixed(1);
console.log(JSON.stringify({ bundle: path.relative(repo, path.join(out, entry)), megabytes: Number(size),
  coreModules: inputs.filter(file => file.startsWith("src/core/")).length, packages }));

/** The published pieces agree: one version everywhere, marketplaces that point at the plugin, skills present. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { packageRoot } from "./package.ts";
import { Server } from "./server.ts";
import { toolsMarkdown } from "./tools-doc.ts";

const root = packageRoot();
const json = (file: string) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));

test("every manifest pins the package's own version for npx", () => {
  const { version, name, bin, files } = json("package.json");
  assert.equal(name, "article-review");
  assert.equal(bin["article-review"], "server/article-review.mjs");
  assert.ok(files.includes("server/") && files.includes("plugins/article-review/skills/"));
  const pin = ["-y", `article-review@${version}`, "mcp"];
  const claude = json("plugins/article-review/.claude-plugin/plugin.json"), codex = json("plugins/article-review/.codex-plugin/plugin.json");
  assert.equal(claude.version, version);
  assert.equal(codex.version, version);
  assert.deepEqual(claude.mcpServers["article-review"].args, pin);
  assert.deepEqual(json("plugins/article-review/.codex-plugin/mcp.json").mcpServers["article-review"].args, pin);
  const readme = fs.readFileSync(path.join(root, "README.md"), "utf8").match(/article-review@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/g) ?? [];
  assert.ok(readme.length && readme.every(p => p === `article-review@${version}`), "README pins the package's version");
});

test("both marketplaces point at the plugin folder, which carries every skill", () => {
  const claude = json(".claude-plugin/marketplace.json"), codex = json(".agents/plugins/marketplace.json");
  assert.equal(claude.plugins[0].source, "./plugins/article-review");
  assert.equal(codex.plugins[0].source.path, "./plugins/article-review");
  const skills = fs.readdirSync(path.join(root, "plugins/article-review/skills")).sort();
  assert.deepEqual(skills, ["argument-draft", "citation-check", "methodology-review", "numbers-check", "reference-check", "reporting-checklist", "section-review"]);
  for (const skill of skills) {
    const text = fs.readFileSync(path.join(root, "plugins/article-review/skills", skill, "SKILL.md"), "utf8");
    assert.match(text, new RegExp(`^---\\nname: ${skill}\\ndescription: .+\\n---\\n`), skill);
  }
});

test("docs/tools.md lists the server's current tools (regenerate with corepack pnpm docs:tools)", () => {
  assert.equal(fs.readFileSync(path.join(root, "docs", "tools.md"), "utf8"), toolsMarkdown(new Server().tools()));
});

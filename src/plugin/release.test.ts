/** The published pieces agree: one version everywhere, marketplaces that point at the plugin, skills present. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { packageRoot } from "./package.ts";

const root = packageRoot();
const json = (file: string) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));

test("every manifest pins the package's own version for npx", () => {
  const { version, name, bin, files } = json("package.json");
  assert.equal(name, "articlereviewer");
  assert.equal(bin.articlereviewer, "server/articlereviewer.mjs");
  assert.ok(files.includes("server/") && files.includes("plugins/articlereviewer/skills/"));
  const pin = ["-y", `articlereviewer@${version}`, "mcp"];
  const claude = json("plugins/articlereviewer/.claude-plugin/plugin.json"), codex = json("plugins/articlereviewer/.codex-plugin/plugin.json");
  assert.equal(claude.version, version);
  assert.equal(codex.version, version);
  assert.deepEqual(claude.mcpServers.articlereviewer.args, pin);
  assert.deepEqual(json("plugins/articlereviewer/.codex-plugin/mcp.json").mcpServers.articlereviewer.args, pin);
});

test("both marketplaces point at the plugin folder, which carries every skill", () => {
  const claude = json(".claude-plugin/marketplace.json"), codex = json(".agents/plugins/marketplace.json");
  assert.equal(claude.plugins[0].source, "./plugins/articlereviewer");
  assert.equal(codex.plugins[0].source.path, "./plugins/articlereviewer");
  const skills = fs.readdirSync(path.join(root, "plugins/articlereviewer/skills")).sort();
  assert.deepEqual(skills, ["argument-draft", "citation-check", "methodology-review", "reference-check", "section-review"]);
  for (const skill of skills) {
    const text = fs.readFileSync(path.join(root, "plugins/articlereviewer/skills", skill, "SKILL.md"), "utf8");
    assert.match(text, new RegExp(`^---\\nname: ${skill}\\ndescription: .+\\n---\\n`), skill);
  }
});

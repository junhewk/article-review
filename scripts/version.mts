/**
 * Set the release version everywhere it is pinned:  pnpm version:set 0.2.0
 * package.json, both plugin manifests, the npx pins the Claude Code and Codex plugins launch, and
 * the README's server command.
 * src/plugin/release.test.ts fails if any of them disagree.
 */
import fs from "node:fs";
import path from "node:path";

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error("usage: pnpm version:set <major.minor.patch>");
  process.exit(2);
}
const repo = path.resolve(import.meta.dirname, "..");
const edit = (file: string, change: (data: any) => void) => {
  const full = path.join(repo, file), data = JSON.parse(fs.readFileSync(full, "utf8"));
  change(data);
  fs.writeFileSync(full, JSON.stringify(data, null, 2) + "\n");
  console.log(`${file}: ${version}`);
};
const pin = (args: string[]) => args.map(arg => arg.startsWith("article-review@") ? `article-review@${version}` : arg);
edit("package.json", data => { data.version = version; });
edit("plugins/article-review/.claude-plugin/plugin.json", data => {
  data.version = version;
  data.mcpServers["article-review"].args = pin(data.mcpServers["article-review"].args);
});
edit("plugins/article-review/.codex-plugin/plugin.json", data => { data.version = version; });
edit("plugins/article-review/.codex-plugin/mcp.json", data => {
  data.mcpServers["article-review"].args = pin(data.mcpServers["article-review"].args);
});
const readme = path.join(repo, "README.md");
fs.writeFileSync(readme, fs.readFileSync(readme, "utf8").replace(/article-review@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/g, `article-review@${version}`));
console.log(`README.md: ${version}`);

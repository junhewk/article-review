import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { connect, locations, remove, serverCommand } from "./connect.ts";
import { packageVersion } from "./package.ts";

function home(t: { after: (fn: () => void) => void }) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articlereviewer-connect-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, env: { HOME: dir } as NodeJS.ProcessEnv, now: () => new Date("2026-12-01T00:00:00Z") };
}
const read = (file: string) => fs.readFileSync(file, "utf8");
const pinned = ["-y", `articlereviewer@${packageVersion()}`, "mcp"];

test("pi: mcp.json gains one server beside the user's, skills are copied with a marker, and remove undoes both", t => {
  const { dir, env, now } = home(t);
  const where = locations("pi", env);
  assert.equal(where.config, path.join(dir, ".pi", "agent", "mcp.json"));
  fs.mkdirSync(path.dirname(where.config), { recursive: true });
  fs.writeFileSync(where.config, JSON.stringify({ mcpServers: { mine: { command: "mine" } }, other: true }));
  const preview = connect("pi", { env, now, dryRun: true });
  assert.ok(preview.changes.some(c => c.action === "update"));
  assert.equal(JSON.parse(read(where.config)).mcpServers.articlereviewer, undefined, "a dry run changes nothing");
  connect("pi", { env, now });
  const config = JSON.parse(read(where.config));
  assert.deepEqual(config.mcpServers.articlereviewer, { command: "npx", args: pinned });
  assert.deepEqual(config.mcpServers.mine, { command: "mine" });
  assert.equal(config.other, true);
  const skill = path.join(where.skills, "articlereviewer-argument-draft");
  assert.match(read(path.join(skill, "SKILL.md")), /^name: articlereviewer-argument-draft$/m);
  assert.ok(fs.existsSync(path.join(skill, ".articlereviewer")));
  assert.equal(fs.readdirSync(path.join(dir, ".articlereviewer", "backups")).length, 1);
  // A second connect changes nothing.
  assert.ok(connect("pi", { env, now }).changes.every(c => c.action === "unchanged"));
  // A user's own folder with our prefix is never touched.
  fs.mkdirSync(path.join(where.skills, "articlereviewer-mine"));
  remove("pi", { env, now });
  assert.deepEqual(Object.keys(JSON.parse(read(where.config)).mcpServers), ["mine"]);
  assert.deepEqual(fs.readdirSync(where.skills), ["articlereviewer-mine"]);
});

test("hermes: config.yaml keeps its comments and servers; skills go under skills/articlereviewer", t => {
  const { dir, env, now } = home(t);
  const where = locations("hermes", { ...env, HERMES_HOME: "~/.hermes-test" });
  assert.equal(where.config, path.join(dir, ".hermes-test", "config.yaml"));
  fs.mkdirSync(path.dirname(where.config), { recursive: true });
  fs.writeFileSync(where.config, "# my Hermes settings\nmodel: local  # keep me\nmcp_servers:\n  filesystem:\n    command: npx\n    args: [\"-y\", \"@modelcontextprotocol/server-filesystem\", \"/tmp\"]\n");
  connect("hermes", { env: { ...env, HERMES_HOME: "~/.hermes-test" }, now, local: true });
  const text = read(where.config), data = parse(text);
  assert.match(text, /# my Hermes settings/);
  assert.match(text, /model: local +# keep me/);
  assert.deepEqual(data.mcp_servers.filesystem.args, ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"]);
  assert.deepEqual(data.mcp_servers.articlereviewer, serverCommand({ local: true }));
  assert.equal(fs.readdirSync(where.skills).length, 5);
  remove("hermes", { env: { ...env, HERMES_HOME: "~/.hermes-test" }, now });
  assert.equal(parse(read(where.config)).mcp_servers.articlereviewer, undefined);
  assert.ok(parse(read(where.config)).mcp_servers.filesystem);
  assert.equal(fs.existsSync(where.skills), false, "the emptied category folder is removed");
});

test("dsh: one MCP client row joins the patch sequence, other rows and !!js values survive, and remove drops only ours", t => {
  const { dir, env, now } = home(t);
  const where = locations("dsh", env);
  assert.equal(where.config, path.join(dir, ".dsh", "cordis.patch.yml"));
  // A fresh file.
  connect("dsh", { env, now });
  let data = parse(read(where.config));
  assert.deepEqual(data, [{ insert: [{ id: "articlereviewer", name: "@deepseek-ai/dsh-mcp-client",
    config: { transport: "stdio", serverName: "articlereviewer", command: "npx", args: pinned } }] }]);
  // An existing patch with someone else's rows.
  const theirs = "# memory\n- insert:\n    - id: memory-my-server\n      name: '@deepseek-ai/dsh-mcp-client'\n      config:\n        serverName: my-memory\n        transport: stdio\n        command: my-memory-mcp\n        args: []\n        env: {}\n        cwd: !!js process.cwd()\n";
  fs.writeFileSync(where.config, theirs);
  connect("dsh", { env, now });
  connect("dsh", { env, now }); // idempotent
  const text = read(where.config);
  assert.match(text, /cwd: !!js process\.cwd\(\)/);
  assert.match(text, /# memory/);
  data = parse(text, { logLevel: "silent" });
  assert.equal(data.length, 2);
  assert.equal(data.filter((op: any) => op.insert.some((row: any) => row.config.serverName === "articlereviewer")).length, 1);
  remove("dsh", { env, now });
  assert.equal(read(where.config).trim(), theirs.trim());
  assert.deepEqual(fs.readdirSync(where.skills), [], "our skills are removed");
});

test("a malformed config is reported and left untouched", t => {
  const { env, now } = home(t);
  const where = locations("dsh", env);
  fs.mkdirSync(path.dirname(where.config), { recursive: true });
  fs.writeFileSync(where.config, "plugins: not-a-sequence\n");
  assert.throws(() => connect("dsh", { env, now }), /not a YAML sequence/);
  assert.equal(read(where.config), "plugins: not-a-sequence\n");
  assert.equal(serverCommand({ platform: "win32" }).command, "cmd");
});

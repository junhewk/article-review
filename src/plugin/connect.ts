/**
 * Register the MCP server and copy the skills into agents that do not read Claude Code or Codex
 * plugins: pi, Hermes and DeepSeek Harness (dsh). Each agent's own config file is edited in place:
 * only the articlereviewer entry is added, replaced or removed; everything else is kept (YAML
 * comments included), and the previous file is backed up under ~/.articlereviewer/backups/.
 * Skills are copied as articlereviewer-<name>/ folders carrying a marker file, and only folders
 * with that marker are ever replaced or removed.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isMap, isSeq, parseDocument, type YAMLSeq } from "yaml";
import { PACKAGE_NAME, bundlePath, packageVersion, skillsDir } from "./package.ts";

export const AGENTS = ["pi", "hermes", "dsh"] as const;
export type Agent = (typeof AGENTS)[number];
export const isAgent = (value: string): value is Agent => (AGENTS as readonly string[]).includes(value);

const MARKER = ".articlereviewer";
const DSH_CLIENT = "@deepseek-ai/dsh-mcp-client";

export type Options = { env?: NodeJS.ProcessEnv; dryRun?: boolean; local?: boolean; platform?: NodeJS.Platform; now?: () => Date };
export type Change = { path: string; action: "create" | "update" | "remove" | "unchanged" | "skip" | "backup"; detail?: string };
export type Result = { agent: Agent; dryRun: boolean; changes: Change[]; next: string };
type Entry = { command: string; args: string[] };

const homeOf = (env: NodeJS.ProcessEnv) => env.HOME?.trim() || os.homedir();
const expand = (value: string, env: NodeJS.ProcessEnv) => value === "~" ? homeOf(env) : value.startsWith("~/") ? path.join(homeOf(env), value.slice(2)) : value;

/** Each agent's config file and the folder our skills go to. */
export function locations(agent: Agent, env: NodeJS.ProcessEnv = process.env): { config: string; skills: string } {
  if (agent === "pi") {
    const dir = expand(env.PI_CODING_AGENT_DIR?.trim() || path.join(homeOf(env), ".pi", "agent"), env);
    return { config: path.join(dir, "mcp.json"), skills: path.join(dir, "skills") };
  }
  if (agent === "hermes") {
    const dir = expand(env.HERMES_HOME?.trim() || path.join(homeOf(env), ".hermes"), env);
    return { config: path.join(dir, "config.yaml"), skills: path.join(dir, "skills", PACKAGE_NAME) };
  }
  const dir = expand(env.DSH_HOME?.trim() || path.join(homeOf(env), ".dsh"), env);
  return { config: path.join(dir, "cordis.patch.yml"), skills: path.join(dir, "skills") };
}

/** How the agent launches the server: the pinned npm version, or this installation with --local. */
export function serverCommand(options: Options = {}): Entry {
  if (options.local) return { command: process.execPath, args: [bundlePath(), "mcp"] };
  const args = ["-y", `${PACKAGE_NAME}@${packageVersion()}`, "mcp"];
  return (options.platform ?? process.platform) === "win32" ? { command: "cmd", args: ["/c", "npx", ...args] } : { command: "npx", args };
}

/** pi: ~/.pi/agent/mcp.json, the usual mcpServers map. */
export function editPi(text: string | null, entry: Entry | null): string {
  const data = text?.trim() ? JSON.parse(text) : {};
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("pi mcp.json is not a JSON object");
  if (data.mcpServers !== undefined && (typeof data.mcpServers !== "object" || Array.isArray(data.mcpServers)))
    throw new Error("pi mcp.json has an mcpServers value that is not an object");
  data.mcpServers ??= {};
  if (entry) data.mcpServers[PACKAGE_NAME] = entry; else delete data.mcpServers[PACKAGE_NAME];
  return JSON.stringify(data, null, 2) + "\n";
}

function parseYaml(text: string | null, what: string) {
  const doc = parseDocument(text ?? "");
  if (doc.errors.length) throw new Error(`${what} is not valid YAML: ${doc.errors[0].message}`);
  return doc;
}

/** Hermes: ~/.hermes/config.yaml, under mcp_servers. */
export function editHermes(text: string | null, entry: Entry | null): string {
  const doc = parseYaml(text, "Hermes config.yaml");
  if (doc.contents !== null && !isMap(doc.contents)) throw new Error("Hermes config.yaml is not a YAML mapping");
  if (entry) doc.setIn(["mcp_servers", PACKAGE_NAME], doc.createNode(entry));
  else if (doc.hasIn(["mcp_servers", PACKAGE_NAME])) doc.deleteIn(["mcp_servers", PACKAGE_NAME]);
  return doc.toString();
}

/** dsh: $DSH_HOME/cordis.patch.yml, a sequence of `insert` operations; ours is one MCP client row. */
export function editDsh(text: string | null, entry: Entry | null): string {
  const doc = parseYaml(text?.trim() ? text : "[]", "dsh cordis.patch.yml");
  if (!isSeq(doc.contents)) throw new Error("dsh cordis.patch.yml is not a YAML sequence of patch operations");
  const ops = doc.contents as YAMLSeq;
  if (!ops.items.length) ops.flow = false; // a new file is written in block style
  for (let i = ops.items.length - 1; i >= 0; i--) {
    const op = ops.items[i];
    if (!isMap(op)) continue;
    const rows = op.get("insert", true);
    if (!isSeq(rows)) continue;
    rows.items = rows.items.filter(row => !(isMap(row) && row.get("name") === DSH_CLIENT && row.getIn(["config", "serverName"]) === PACKAGE_NAME));
    if (!rows.items.length && op.items.length === 1) ops.items.splice(i, 1);
  }
  if (entry) ops.add(doc.createNode({ insert: [{ id: PACKAGE_NAME, name: DSH_CLIENT,
    config: { transport: "stdio", serverName: PACKAGE_NAME, command: entry.command, args: entry.args } }] }));
  return doc.toString();
}

const EDIT: Record<Agent, (text: string | null, entry: Entry | null) => string> = { pi: editPi, hermes: editHermes, dsh: editDsh };

const NEXT: Record<Agent, string> = {
  pi: "Run /reload in pi (or start a new session). The tools appear as mcp__articlereviewer__*; the skills as /skill:articlereviewer-*.",
  hermes: "Run /reload mcp in Hermes (or restart it). `hermes mcp test articlereviewer` checks the connection.",
  dsh: "Start a new dsh session. The server is registered through the " + DSH_CLIENT + " plugin row; if dsh reports that plugin missing, add it to your profile.",
};

/** Our skills, renamed articlereviewer-<name> so they cannot collide with another skill. */
function ourSkills(): Array<{ name: string; text: string }> {
  return fs.readdirSync(skillsDir(), { withFileTypes: true }).filter(d => d.isDirectory()).sort((a, b) => a.name.localeCompare(b.name)).map(d => {
    const text = fs.readFileSync(path.join(skillsDir(), d.name, "SKILL.md"), "utf8");
    const name = `${PACKAGE_NAME}-${d.name}`;
    return { name, text: text.replace(/^name:\s*.+$/m, `name: ${name}`) };
  });
}

function writeAtomic(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + ".tmp", text);
  fs.renameSync(file + ".tmp", file);
}

function plan(agent: Agent, install: boolean, options: Options): { changes: Change[]; apply: () => void } {
  const env = options.env ?? process.env, where = locations(agent, env), changes: Change[] = [], steps: Array<() => void> = [];
  // The config entry.
  const before = fs.existsSync(where.config) ? fs.readFileSync(where.config, "utf8") : null;
  const after = EDIT[agent](before, install ? serverCommand(options) : null);
  if (after === (before ?? "") || (before === null && !install)) changes.push({ path: where.config, action: "unchanged" });
  else {
    if (before !== null) {
      const stamp = (options.now?.() ?? new Date()).toISOString().replace(/[:.]/g, "-");
      const backup = path.join(homeOf(env), ".articlereviewer", "backups", `${agent}-${path.basename(where.config)}-${stamp}`);
      changes.push({ path: backup, action: "backup", detail: where.config });
      steps.push(() => { fs.mkdirSync(path.dirname(backup), { recursive: true }); fs.copyFileSync(where.config, backup); });
    }
    changes.push({ path: where.config, action: before === null ? "create" : "update", detail: install ? "articlereviewer MCP server" : "articlereviewer entry removed" });
    steps.push(() => writeAtomic(where.config, after));
  }
  // The skills: only folders carrying our marker are replaced or removed.
  const existing = fs.existsSync(where.skills) ? fs.readdirSync(where.skills).filter(name => name.startsWith(`${PACKAGE_NAME}-`)) : [];
  const ours = (name: string) => fs.existsSync(path.join(where.skills, name, MARKER));
  const wanted = install ? ourSkills() : [];
  for (const name of existing) if (!wanted.some(skill => skill.name === name)) {
    if (!ours(name)) { changes.push({ path: path.join(where.skills, name), action: "skip", detail: "not installed by articlereviewer; left alone" }); continue; }
    changes.push({ path: path.join(where.skills, name), action: "remove" });
    steps.push(() => fs.rmSync(path.join(where.skills, name), { recursive: true, force: true }));
  }
  for (const skill of wanted) {
    const dir = path.join(where.skills, skill.name), present = fs.existsSync(dir);
    if (present && !ours(skill.name)) { changes.push({ path: dir, action: "skip", detail: "a folder of this name exists and was not installed by articlereviewer" }); continue; }
    const same = present && fs.existsSync(path.join(dir, "SKILL.md")) && fs.readFileSync(path.join(dir, "SKILL.md"), "utf8") === skill.text;
    changes.push({ path: dir, action: same ? "unchanged" : present ? "update" : "create" });
    if (!same) steps.push(() => {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "SKILL.md"), skill.text);
      fs.writeFileSync(path.join(dir, MARKER), `installed by ${PACKAGE_NAME} ${packageVersion()}\n`);
    });
  }
  if (!install && agent === "hermes" && fs.existsSync(where.skills)) steps.push(() => {
    if (!fs.readdirSync(where.skills).length) fs.rmdirSync(where.skills);
  });
  return { changes, apply: () => { for (const step of steps) step(); } };
}

export function connect(agent: Agent, options: Options = {}): Result {
  const { changes, apply } = plan(agent, true, options);
  if (!options.dryRun) apply();
  return { agent, dryRun: !!options.dryRun, changes, next: NEXT[agent] };
}

export function remove(agent: Agent, options: Options = {}): Result {
  const { changes, apply } = plan(agent, false, options);
  if (!options.dryRun) apply();
  return { agent, dryRun: !!options.dryRun, changes, next: `articlereviewer is no longer registered with ${agent}.` };
}

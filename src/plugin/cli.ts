/**
 * The articlereviewer command:
 *   articlereviewer mcp                           the MCP server on stdio (what agents launch)
 *   articlereviewer connect <agent> [--dry-run] [--local]
 *   articlereviewer remove <agent> [--dry-run]
 */
import { AGENTS, connect, isAgent, remove, type Result } from "./connect.ts";
import { serve } from "./mcp.ts";
import { packageVersion } from "./package.ts";

const MARKETPLACE: Record<string, string> = {
  "claude-code": "In Claude Code:\n  /plugin marketplace add junhewk/articlereviewer\n  /plugin install articlereviewer@articlereviewer",
  codex: "In a terminal:\n  codex plugin marketplace add junhewk/articlereviewer\n  codex plugin add articlereviewer@articlereviewer",
};

function usage(): string {
  return `articlereviewer ${packageVersion()}

  articlereviewer mcp                       Run the MCP server on stdio (agents launch this)
  articlereviewer connect <agent>           Register the server and copy the skills
  articlereviewer remove <agent>            Undo connect
    agents: ${AGENTS.join(", ")} (claude-code and codex use their plugin marketplaces)
    --dry-run   show what would change, change nothing
    --local     register this installation (node <path>; for a checkout or a global install)
                instead of npx articlereviewer@${packageVersion()}
`;
}

function report(result: Result): string {
  const lines = [`${result.dryRun ? "Would change" : "Changed"} for ${result.agent}:`];
  for (const change of result.changes) lines.push(`  ${change.action.padEnd(9)} ${change.path}${change.detail ? `  (${change.detail})` : ""}`);
  if (!result.dryRun) lines.push("", result.next);
  return lines.join("\n");
}

export async function main(argv: string[]): Promise<number> {
  const [command, target, ...rest] = argv;
  const flags = new Set(rest.filter(arg => arg.startsWith("--")));
  const unknown = [...flags].filter(flag => !["--dry-run", "--local"].includes(flag));
  if (command === "mcp") { await serve(); return 0; }
  if (command === "--version" || command === "-v") { console.log(packageVersion()); return 0; }
  if (!command || command === "help" || command === "--help" || command === "-h") { console.log(usage()); return 0; }
  if ((command === "connect" || command === "remove") && target && MARKETPLACE[target]) { console.log(MARKETPLACE[target]); return 0; }
  if ((command !== "connect" && command !== "remove") || !target || !isAgent(target) || unknown.length || rest.some(arg => !arg.startsWith("--"))) {
    console.error(usage()); return 2;
  }
  try {
    const options = { dryRun: flags.has("--dry-run"), local: flags.has("--local") };
    console.log(report(command === "connect" ? connect(target, options) : remove(target, options)));
    return 0;
  } catch (error) {
    console.error(`articlereviewer: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

main(process.argv.slice(2)).then(code => { if (code) process.exitCode = code; }, error => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});

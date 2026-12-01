/** Where the installed package lives: its version, the bundled server and the agent skills. */
import fs from "node:fs";
import path from "node:path";

export const PACKAGE_NAME = "articlereviewer";

/** The folder holding this package's package.json, from the bundle (server/) or a checkout (src/plugin/). */
export function packageRoot(from = import.meta.dirname): string {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const file = path.join(dir, "package.json");
    if (fs.existsSync(file)) {
      try { if (JSON.parse(fs.readFileSync(file, "utf8")).name === PACKAGE_NAME) return dir; } catch { /* not ours */ }
    }
    if (path.dirname(dir) === dir) throw new Error(`${PACKAGE_NAME}: package.json not found above ${from}`);
  }
}

export const packageVersion = (): string => JSON.parse(fs.readFileSync(path.join(packageRoot(), "package.json"), "utf8")).version;
/** The agent skills shipped with the package (the Claude Code and Codex plugin's skills). */
export const skillsDir = () => path.join(packageRoot(), "plugins", PACKAGE_NAME, "skills");
/** The bundled CLI and MCP server. */
export const bundlePath = () => path.join(packageRoot(), "server", `${PACKAGE_NAME}.mjs`);

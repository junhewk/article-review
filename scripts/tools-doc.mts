/** Write docs/tools.md from the server's own tool list. */
import fs from "node:fs";
import path from "node:path";
import { Server } from "../src/plugin/server.ts";
import { toolsMarkdown } from "../src/plugin/tools-doc.ts";
import { packageRoot } from "../src/plugin/package.ts";

const file = path.join(packageRoot(), "docs", "tools.md");
fs.writeFileSync(file, toolsMarkdown(new Server().tools()));
console.log(`wrote ${path.relative(packageRoot(), file)}`);

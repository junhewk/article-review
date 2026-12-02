/** The plugin's tool surface: every module's tools, with calls on one folder run in order. */
import { ToolError, type Module, type Obj, type Tool } from "./common.ts";
import { Workspace } from "./workspace.ts";
import { ArgumentModule } from "./argument.ts";
import { ReferencesModule } from "./references.ts";
import { PassageModule } from "./passages.ts";
import { CitationsModule } from "./citations.ts";
import { NumbersModule } from "./numbers.ts";
import { ChecklistModule } from "./checklists.ts";
import { packageVersion } from "./package.ts";

export const SERVER_NAME = "article-review";
export const SERVER_VERSION = packageVersion();

export class Server {
  readonly workspace: Workspace;
  private readonly modules: Module[];
  private readonly routes = new Map<string, Module>();
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(options: { cwd?: string; clock?: () => string } = {}) {
    this.workspace = new Workspace(options);
    this.modules = [this.workspace, new ArgumentModule(this.workspace), new PassageModule(this.workspace), new ReferencesModule(this.workspace), new CitationsModule(this.workspace), new NumbersModule(this.workspace), new ChecklistModule(this.workspace)];
    for (const module of this.modules) for (const tool of module.tools()) {
      if (this.routes.has(tool.name)) throw new Error(`duplicate tool ${tool.name}`);
      this.routes.set(tool.name, module);
    }
  }

  tools(): Tool[] { return this.modules.flatMap(module => module.tools()); }

  async call(name: string, args: Obj): Promise<Obj> {
    const module = this.routes.get(name);
    if (!module) throw new ToolError(`Unknown tool ${name}`);
    const key = module.key?.(args ?? {}) ?? null;
    if (!key) return module.call(name, args ?? {});
    // One folder's calls run in order: reading issues selectors into shared state.
    const prior = this.queues.get(key) ?? Promise.resolve();
    const run = prior.catch(() => undefined).then(() => module.call(name, args ?? {}));
    this.queues.set(key, run);
    try { return await run; } finally { if (this.queues.get(key) === run) this.queues.delete(key); }
  }
}

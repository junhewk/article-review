/**
 * The kernels' packaged texts (the review skills under `resources/`). A checkout reads them beside
 * this file; a bundle ships the same folder beside its entry file, which is where
 * `import.meta.dirname` then points. A host may point elsewhere with configureResources.
 */
import fs from "node:fs";
import path from "node:path";

export class Resources {
  constructor(private readonly root: string) {}
  readText(relative: string): string { return fs.readFileSync(path.join(this.root, relative), "utf8"); }
  readBytes(relative: string): Buffer { return fs.readFileSync(path.join(this.root, relative)); }
  /** The fixed virtual path a skill's text goes by in a prompt; no local path leaves. */
  location(relative: string): string { return "/articlereviewer/" + relative; }
}

let current = new Resources(path.resolve(import.meta.dirname, "resources"));

export const resources = () => current;

/** Read the texts from another folder (for example, a bundle's data directory). */
export function configureResources(root: string): void { current = new Resources(root); }

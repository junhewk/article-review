/**
 * Files a single-executable build carries inside itself (docs/typescript-port.md, stage 9).
 *
 * The executable's entry sets globalThis.__REVIEWTAB_EMBEDDED__ before the app loads: a map from
 * a file's place in the release ("web/dist/index.html", "app/resources.sealed",
 * "pdfjs-dist/cmaps/UniJIS-UCS2-H.bcmap") to a path Bun can read inside the executable. A checkout
 * and the Node build have no map, and every reader uses the file on disk as before.
 */
const registry = (): Record<string, string> | undefined => (globalThis as { __REVIEWTAB_EMBEDDED__?: Record<string, string> }).__REVIEWTAB_EMBEDDED__;

/** Whether this process runs from a single-executable build. */
export const isEmbedded = () => registry() !== undefined;

/** The readable path of a file the executable embeds, or undefined (not embedded, or no such file). */
export function embedded(place: string): string | undefined {
  const map = registry();
  return map && Object.hasOwn(map, place) ? map[place] : undefined;
}

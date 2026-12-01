/** Shared plugin contract; see index.ts. */
import { messages } from "../i18n.ts";

// Messages the reviewer reads; they follow the request's interface language.
const say = messages({
  noParagraphs: (label: string) => `${label}에서 읽을 수 있는 문단을 찾지 못했습니다. 스캔본이거나 내용이 비어 있을 수 있습니다.`,
}, {
  noParagraphs: (label: string) => `No readable paragraphs were found in this ${label} file. It may be scanned or empty.`,
});
export type BlockKind = "heading" | "paragraph" | "table_row" | "footnote" | "endnote";
export type ParsedBlock = { locator: string; kind: BlockKind; text: string };
export type ParsedSource = { format: string; parser: string; blocks: ParsedBlock[]; warnings: string[]; pageCount?: number };
export type ParseContext = { scratch: string; signal?: AbortSignal };
export type DocumentPlugin = { id: string; version: number; extensions: string[]; label: string; parse(file: string, ctx: ParseContext): Promise<ParsedSource> };

/** Thrown for unreadable, encrypted or unsupported files; intake shows the message and keeps the current source. */
export class DocumentPluginError extends Error {}

export const pluginName = (p: DocumentPlugin) => `${p.id}@${p.version}`;

/** Collapse runs of spaces/tabs like creview's `_clean`, keep line breaks, and trim. */
export function clean(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim();
}

/** Final shape check before blocks leave the plugin; creview repeats it authoritatively. */
export function finish(plugin: DocumentPlugin, blocks: ParsedBlock[], warnings: string[], pageCount?: number): ParsedSource {
  const kept = blocks.map(b => ({ ...b, text: clean(b.text) })).filter(b => b.text);
  if (!kept.length) throw new DocumentPluginError(say().noParagraphs(plugin.label));
  return { format: plugin.id, parser: pluginName(plugin), blocks: kept, warnings: [...new Set(warnings)], ...(pageCount ? { pageCount } : {}) };
}

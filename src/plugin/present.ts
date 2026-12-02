/**
 * Shared presentation for every module: a short `summary` the agent shows in the conversation
 * (one line per item) and a report file with the details. Blocks are separated by blank lines and
 * item lines are list items, so the same text reads as plain text and as markdown.
 */
export type Language = "ko" | "en";
export type Obj = Record<string, any>;

export const flat = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();

/** At most `max` characters on one line, cut with an ellipsis. */
export function clip(value: unknown, max: number): string {
  const chars = [...flat(value)];
  return chars.length > max ? chars.slice(0, max - 1).join("").trimEnd() + "…" : chars.join("");
}

/** Join blocks with blank lines; a block may be several lines. Empty blocks drop out. */
export function blocks(...parts: Array<string | Array<string | false | null | undefined> | false | null | undefined>): string {
  return parts.map(part => Array.isArray(part) ? part.filter(Boolean).join("\n") : part || "").filter(Boolean).join("\n\n");
}

/** A source passage on one line: “quote” (locator). */
export const quoted = (q: Obj) => `“${flat(q?.quote ?? q?.text)}”${q?.locator ? ` (${flat(q.locator)})` : ""}`;

/** What every summary-returning tool tells the agent. */
export const SHOW = "Start your reply with `summary`, exactly as written: the same lines and markdown, nothing changed, "
  + "reordered or left out. Any explanation of your own comes after it, briefly. Point to the report file for the details.";

/** open_source's show: its summary is for when the user asks; what needs checking reaches the user in module summaries. */
export const SHOW_IF_ASKED = "Do not show this summary unless the user asks about the source's structure; start your reply with the "
  + "module's summary instead.";
export const SHOW_CHECK = "Parts of the structure rest on inference or corrections (listed in check); every module summary will "
  + "carry a 'Structure to check' line. Look at those parts in structure.md and correct them with source_structure if wrong. "
  + SHOW_IF_ASKED;

/** `ref-0012` → `R12`. */
export const shortRef = (id: unknown) => {
  const match = /^ref-0*(\d+)$/.exec(String(id ?? ""));
  return match ? `R${match[1]}` : String(id ?? "");
};

/**
 * Retractions, expressions of concern and corrections a bibliographic record carries, read from
 * replies already received (nothing is fetched for them):
 *
 * - Crossref: `updated-by` on a work names the notices that update it, from the publisher or the
 *   Retraction Watch Database (`source`); `update-to` on a record means the record is itself such
 *   a notice, about another work.
 * - OpenAlex: `is_retracted`.
 *
 * A record without a notice is not proof that the work stands: a notice may be unindexed.
 */
type Obj = Record<string, any>;
export type NoticeKind = "retraction" | "concern" | "correction";
export type Notice = { kind: NoticeKind; type: string; doi: string | null; sources: string[]; date: string | null; self: boolean };

const KINDS: Record<string, NoticeKind> = {
  retraction: "retraction", partial_retraction: "retraction", withdrawal: "retraction", removal: "retraction",
  expression_of_concern: "concern",
  correction: "correction", corrigendum: "correction", erratum: "correction", addendum: "correction", clarification: "correction",
};
const ORDER: NoticeKind[] = ["retraction", "concern", "correction"];
export const RETRACTION_WATCH_CREDIT = "Retraction data: Crossref, including the Retraction Watch Database (The Center for Scientific Integrity).";

const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const typeOf = (v: unknown) => String(v ?? "").toLowerCase().replace(/[\s-]+/g, "_");
const doiOf = (v: unknown) => typeof v === "string" && v.trim() ? v.trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, "") : null;
function dateOf(v: unknown): string | null {
  if (!isObj(v)) return null;
  const parts = v["date-parts"]?.[0];
  if (Array.isArray(parts) && parts.length && Number.isInteger(parts[0]))
    return parts.slice(0, 3).map((p: number, i: number) => i ? String(p).padStart(2, "0") : String(p)).join("-");
  return typeof v["date-time"] === "string" ? v["date-time"].slice(0, 10) : null;
}

/** The notices one record carries, most serious first; the same notice from two sources is one notice. */
export function updateNotices(provider: unknown, record: unknown): Notice[] {
  if (!isObj(record)) return [];
  const found: Notice[] = [];
  const add = (notice: Notice) => {
    const same = found.find(n => n.type === notice.type && n.doi === notice.doi && n.self === notice.self);
    if (same) { for (const s of notice.sources) if (!same.sources.includes(s)) same.sources.push(s); same.date ??= notice.date; }
    else found.push(notice);
  };
  if (provider === "crossref") {
    for (const [field, self] of [["updated-by", false], ["update-to", true]] as const) {
      const list = record[field];
      if (!Array.isArray(list)) continue;
      for (const u of list) {
        const type = isObj(u) ? typeOf(u.type) : "", kind = KINDS[type];
        if (!kind) continue;
        add({ kind, type, doi: doiOf(u.DOI), sources: [typeof u.source === "string" && u.source ? u.source : "crossref"], date: dateOf(u.updated), self });
      }
    }
  } else if (provider === "openalex" && record.is_retracted === true) {
    add({ kind: "retraction", type: "retraction", doi: null, sources: ["openalex"], date: null, self: false });
  }
  return found.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}

/** Notices from several records, merged and ordered. */
export function mergeNotices(lists: Notice[][]): Notice[] {
  const out: Notice[] = [];
  for (const notice of lists.flat()) {
    const same = out.find(n => n.type === notice.type && n.doi === notice.doi && n.self === notice.self);
    if (same) { for (const s of notice.sources) if (!same.sources.includes(s)) same.sources.push(s); same.date ??= notice.date; }
    else out.push({ ...notice, sources: [...notice.sources] });
  }
  return out.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}

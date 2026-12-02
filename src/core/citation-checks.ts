/** Separate deterministic format and bibliography-record checks. No model or network here.
 * Basic checks use only saved replies from the exact metadata URLs built from the saved entries. */
import { localReport, normalized } from "./references.ts";
import { identityOf, referenceStart, valid } from "./reference-review.ts";
import { mergeNotices } from "./update-notices.ts";
import { structureOf } from "./document-structure.ts";

type Obj = Record<string, any>;
const doi = (value: unknown) => String(value ?? "").toLowerCase().replace(/^https?:\/\/doi\.org\//, "").replace(/[.,;]+$/, "");
function yearOf(value: any): string {
  const year = typeof value === "object" && value !== null ? value["date-parts"]?.[0]?.[0] : String(value ?? "").match(/^\d{4}/)?.[0];
  return /^\d{4}$/.test(String(year ?? "")) ? String(year) : "";
}

export function citationChecks(document: Obj, supplied: Obj | null = null): Obj {
  const state = supplied ?? referenceStart(document);
  valid(document, state);
  const local = localReport(document.segments, structureOf(document));
  const basic = state.entries.map((entry: Obj) => {
    const lookups = state.lookups.filter((l: Obj) => l.referenceId === entry.reference_id);
    const expected = (entry.dois ?? []).map(doi), text = normalized(entry.text);
    const candidates = lookups.flatMap((lookup: Obj) => (lookup.candidates ?? []).map((candidate: Obj) => {
      const title = normalized(candidate.title ?? ""), actualDoi = doi(candidate.doi), year = yearOf(candidate.published);
      const titleMatch = Boolean(title && text.includes(title));
      const doiMatch = Boolean(actualDoi && expected.includes(actualDoi));
      const named = (name: string) => {
        const words = name.trim().split(/\s+/); const family = normalized(words.at(-1) ?? "");
        return Boolean(family && text.split(" ").includes(family));
      };
      const authorOverlap = (candidate.authors ?? []).some(named);
      // A record led by someone the entry does not name (a book review lists its reviewer first) is not the cited work as it stands.
      const firstAuthorNamed = !candidate.authors?.length || named(candidate.authors[0]);
      const yearMatch = Boolean(year && new RegExp(`(?<![0-9])${year}(?![0-9])`).test(entry.text));
      const recordFound = titleMatch && (expected.length ? doiMatch : authorOverlap && yearMatch);
      const fieldDifferences = [...(candidate.authors?.length && !authorOverlap ? ["author_name"] : authorOverlap && !firstAuthorNamed ? ["first_author"] : []),
        ...(year && !yearMatch ? ["year"] : [])];
      const matched = !entry.boundaryUnverified && recordFound && !fieldDifferences.length;
      return { lookupId: lookup.id, provider: lookup.provider, url: lookup.url, key: candidate.key,
        title: candidate.title ?? null, doi: actualDoi || null, authors: candidate.authors ?? [], year: year || null,
        notices: candidate.notices ?? [],
        status: matched ? "matching_record" : doiMatch || recordFound ? "metadata_difference" : "candidate_only",
        recordFound, fieldDifferences,
        fieldChecks: { titleExcerptMatch: titleMatch, doiMatch, authorNameOverlap: authorOverlap, firstAuthorNamed, yearMentionMatch: yearMatch },
        verifiedFields: matched && doiMatch ? ["doi", "title"] : [],
        unverifiedFields: ["complete_author_list", "publication_version", "source_content", "citation_support"],
      };
    }));
    const matches = candidates.filter((c: Obj) => c.status === "matching_record");
    const identities = new Set(matches.map((c: Obj) => c.doi || c.key));
    const attempted = lookups.filter((l: Obj) => l.status !== "pending");
    // A notice counts for the entry when its record could be the cited work: matching, differing only in
    // fields, or the identity the reviewer chose. A notice on a mere candidate is not the entry's.
    const chosen = identityOf(state, entry.reference_id)?.key;
    const notices = mergeNotices(candidates.filter((c: Obj) => c.status !== "candidate_only" || c.key === chosen).map((c: Obj) => c.notices));
    return { referenceId: entry.reference_id, text: entry.text, boundaryUnverified: entry.boundaryUnverified === true,
      status: identities.size > 1 ? "ambiguous" : matches.length ? "matching_record"
        : candidates.some((c: Obj) => c.status === "metadata_difference") ? "metadata_difference"
        : candidates.length ? "candidate_only" : attempted.length ? "unresolved" : "not_checked",
      notices, candidates, attempts: lookups.map((l: Obj) => ({ id: l.id, provider: l.provider, url: l.url,
        status: l.status, error: l.error ?? null })), fabricationProven: false,
    };
  });
  return { version: "citation-checks-1", sourceHash: document.sha256, referenceRevision: state.revision ?? 0,
    mechanical: { scope: "local_format_and_consistency", modelCalls: 0, networkRequests: 0,
      citationStyle: local.citation_style, parseConfidence: state.parseConfidence,
      referenceCount: state.entries.length, provisionalEntries: state.entries.filter((e: Obj) => e.boundaryUnverified).length,
      issues: state.issues, warnings: state.warnings,
      limits: ["Parsing may be incomplete; possible unmatched citations require inspection.",
        "Checks numbering, detected links, duplicates and DOI syntax, not a journal-specific style guide or source truth."] },
    basic: { scope: "bibliographic_records_only", modelCalls: 0, fulltextFetch: false, entries: basic,
      limits: ["A matching bibliographic record is not proof of source content or substantive citation support.",
        "Missing, failed, ambiguous and unindexed records are unresolved, not proof of a fabricated or nonexistent citation.",
        "Reading this report makes no lookup; each lookup is a separate request to the exact URL built from the entry.",
        "Retractions, expressions of concern and corrections are read from the records looked up; an entry not looked up, or a record without a notice, may still have one."] },
    deep: { scope: "citation_content", experimental: true, requiresExplicitSelection: true,
      fulltextLimitations: "Experimental. Full-text retrieval has limitations: access restrictions, missing/indexed versions, unavailable PDFs and unreadable content can prevent a comparison. Missing text is not contradiction." },
  };
}

export const methods = {
  citation_checks: { params: ["document", "state"], run: (kw: Obj) => citationChecks(kw.document, kw.state ?? null) },
};

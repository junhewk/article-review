/** Route a declared concern, not a second semantic review or a citation verdict. */
export const CITATION_OWNERSHIP = "section-citation-ownership-1";
export const CONCERN_DOMAINS = ["study_or_argument", "citation_only", "uncertain"] as const;
export const OWNERSHIP_INSTRUCTION = `Classify each candidate's concernDomain before saving it.
study_or_argument concerns THIS manuscript's study, procedures, participants, analysis,
disclosures or substantive argument; citing a source does not make such a concern citation-only.
citation_only concerns a cited publication's identity, format, existence, scope, content or
attribution. Incompatible descriptions of the SAME cited publication are citation_only even
when both descriptions are in the manuscript and no external verification is needed to notice
the difference. Citation review owns those concerns, not a methodology consistency criterion.
Use uncertain if the ownership cannot be separated. Split genuinely distinct concerns, but do
not relabel a citation-only concern or add irrelevant study claims to evade ownership.
The core retains citation_only and uncertain proposals as observations, not section questions.
No citation task, lookup, approval or finding credit is created by this routing. A reviewer must
separately choose the appropriate citation mode; format/basic checks do not verify source content.
This is a model classification, not a host-verified semantic determination. No second review pass.`;

export function concernOwnership(domain: typeof CONCERN_DOMAINS[number]) {
  return { policy: CITATION_OWNERSHIP, domain,
    owner: domain === "study_or_argument" ? "section_review" : domain === "citation_only" ? "citation_review" : "unresolved",
    semanticClassificationVerified: false };
}

export function ownershipHolds(domain: typeof CONCERN_DOMAINS[number]): string[] {
  return domain === "citation_only" ? ["citation_review_owned"] : domain === "uncertain" ? ["review_ownership_uncertain"] : [];
}

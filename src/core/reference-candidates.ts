/**
 * core/src/crp_core/reference_candidates.py: existing candidate identity checks and conservative
 * alternate-source eligibility.
 */
import { entryOf } from "./reference-review.ts";
import { arxivId, concat, doi, item, iterate, norm, pget, pyIn, str } from "./scholarly.ts";
import { compile, escape, split } from "./compat/regex.ts";
import { splitWhitespace, strip } from "./compat/text.ts";
import { isDict, same, truthy } from "./python-values.ts";

type Obj = Record<string, any>;

/** _first_family: the candidate's first author's family name, from its bibliography if the service gave one. */
export function firstFamily(c: Obj): string {
  const bibliography = pget(c, "bibliography");
  const people = truthy(bibliography) ? bibliography : {};
  const listed = pget(people, "authors");
  const authors = truthy(listed) ? listed : [];
  let family = truthy(authors) && isDict(item(authors, 0)) ? pget(item(authors, 0), "family") : null;
  if (!truthy(family) && truthy(pget(c, "authors"))) {
    const words = splitWhitespace(str(item(item(c, "authors"), 0)));
    family = words.length ? words[words.length - 1] : "";
  }
  return norm(truthy(family) ? family : "");
}

/** _locates: the cited entry names this candidate's volume and first page. */
export function locates(c: Obj, text: string): boolean {
  const bibliography = pget(c, "bibliography");
  const bib = truthy(bibliography) ? bibliography : {};
  const volume = str(truthy(pget(bib, "volume")) ? bib.volume : ""), pages = str(truthy(pget(bib, "pages")) ? bib.pages : "");
  const first = strip(split("[-–—]", pages, 1)[0]!);
  const number = (v: string) => compile(`(?<![0-9])${escape(v)}(?![0-9])`).search(text);
  return Boolean(volume && first && number(volume) && number(first));
}

export function binding(job: Obj, c: Obj): Obj {
  const entry = entryOf(job, item(c, "referenceId"));
  const f = item(c, "queryFields");
  const title = norm(item(c, "title"));
  const titleOk = Boolean(title && pyIn(title, norm(item(entry, "text"))));
  const doiOk = truthy(item(f, "doi")) && same(item(f, "doi"), doi(pget(c, "doi")));
  // The cited author excerpt may be one surname or the whole author list.
  const family = firstFamily(c);
  const authorOk = truthy(item(f, "author")) && (iterate(item(c, "authors")).some(a => pyIn(norm(item(f, "author")), norm(a)))
    || Boolean(family && pyIn(family, norm(item(f, "author")))));
  const yearOk = truthy(item(f, "year")) && same(item(f, "year"), pget(c, "year"));
  let matched = titleOk && (doiOk || authorOk && yearOk) && !(truthy(item(f, "doi")) && !doiOk);
  const aid = arxivId(item(entry, "text"));
  if (aid) {
    const tail = aid.slice(aid.lastIndexOf("/") + 1);
    const base = tail.includes("v") ? aid.slice(0, aid.lastIndexOf("v")) : aid;
    matched = matched && doi(pget(c, "doi")) === "10.48550/arxiv." + base;
    if (aid !== base) matched = matched && same(pget(c, "version"), aid);
  }
  return {
    candidateId: item(c, "id"),
    status: matched ? "machine_match" : "needs_confirmation",
    reason: matched ? "서지 제목과 식별자 또는 저자·연도 일치 · 기계 식별이며 사용자 확인 아님"
      : "서지 동일성을 자동 확정할 수 없습니다. 후보를 확인해 주세요.",
    title: item(c, "title"), doi: pget(c, "doi"), version: pget(c, "version"),
    publicationType: pget(c, "publicationType", "unknown"),
  };
}

export const OTHER_COPY = "같은 서지의 다른 판입니다. 원고가 인용한 권·쪽은 다른 후보와 일치합니다.";

/** Every candidate of every lookup, in order, each lookup read when reached (as a comprehension does). */
function* allCandidates(state: Obj): Generator<Obj> {
  for (const lookup of iterate(item(state, "lookups"))) yield* iterate(pget(lookup, "candidates", []));
}

export function bindingFor(state: Obj, job: Obj, c: Obj): Obj {
  const result = binding(job, c);
  const matches: Obj[] = [];
  for (const other of allCandidates(state)) {
    if (same(item(other, "jobId"), item(job, "id")) && same(item(other, "referenceId"), item(c, "referenceId"))
      && binding(job, other).status === "machine_match") matches.push(other);
  }
  const identity = (other: Obj): string => doi(pget(other, "doi")) || concat(concat(item(other, "provider"), ":"), item(other, "identifier"));
  const identities = new Set(matches.map(identity));
  if (identities.size > 1) {
    // A work published in several journals at once: the volume and first page the entry cites
    // pick out one of them. Otherwise the reviewer chooses.
    const text = item(entryOf(job, item(c, "referenceId")), "text");
    const located = new Set(matches.filter(other => locates(other, text)).map(identity));
    if (located.size === 1) {
      if (result.status === "machine_match" && !located.has(identity(c))) Object.assign(result, { status: "needs_confirmation", reason: OTHER_COPY });
      return result;
    }
  }
  if (identities.size > 1) {
    Object.assign(result, { status: "needs_confirmation", reason: "일치 가능한 서로 다른 문헌이 여러 개입니다. 사용자가 후보를 선택해야 합니다." });
  }
  return result;
}

const ARTICLE_TYPES = ["journal-article", "indexed-article", "article"];

/**
 * alternate_sources: keep candidates separate. An alternative is an explicit model tool choice.
 * Same DOI alone is insufficient. Both independent bibliography matching and compatible
 * title/version/type are required. Reviewer identity choices are locked. This does not certify
 * the version of an unread hosted body.
 */
export function alternateSources(state: Obj, job: Obj, selected: Obj): Obj[] {
  const current = pget(item(job, "bindings"), item(selected, "referenceId"), {});
  if (!same(pget(current, "status"), "machine_match") || !doi(pget(selected, "doi"))) return [];
  const result: Obj[] = [];
  for (const lookup of iterate(item(state, "lookups"))) {
    for (const c of iterate(pget(lookup, "candidates", []))) {
      if (!same(item(c, "jobId"), item(job, "id")) || !same(item(c, "referenceId"), item(selected, "referenceId"))
        || same(item(c, "id"), item(selected, "id"))
        || doi(pget(c, "doi")) !== doi(pget(selected, "doi"))
        || norm(item(c, "title")) !== norm(item(selected, "title"))
        || !same(truthy(pget(c, "version")) ? c.version : null, truthy(pget(selected, "version")) ? selected.version : null)
        || !pyIn(pget(c, "publicationType"), ARTICLE_TYPES)
        || !pyIn(pget(selected, "publicationType"), ARTICLE_TYPES)
        || bindingFor(state, job, c).status !== "machine_match") continue;
      result.push(c);
    }
  }
  return result;
}

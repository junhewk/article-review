---
name: reference-check
description: Check a local manuscript's references (참고문헌 점검): bibliography format and consistency, citation-to-entry links, and bibliographic records at Crossref or OpenAlex. Use when the user asks to check, verify or look up the references or citations of a local paper or manuscript file.
---

# Reference check

The article-review tools parse the source's bibliography and check it in two layers.

- **Format and consistency** (`references_check`): numbering, in-text citations without an entry,
  entries never cited, duplicates and DOI syntax. No network request.
- **Bibliographic records** (`references_lookup`): one HTTPS request to Crossref or OpenAlex, from
  a URL the server builds from the saved entry (its DOI first, or its text with
  `search_mode: "bibliography"`). The server reaches only fixed scholarly APIs, never a URL you or
  the source supply.

## Workflow

`language` is `en` unless the user writes in Korean or asks for Korean; then it is `ko`. Pass the
same value to every call, `open_source` included.

**Showing results.** Every summary a module returns goes at the start of your reply, exactly as
returned: the same lines and markdown, nothing changed, reordered or left out. `open_source`'s
summary is shown only when the user asks about the source's structure; when part of the structure
needs checking, the module summaries carry a "Structure to check" line. Your own explanation, if
any, comes after the summary, briefly.

Do not check numbers with your own code or arithmetic; the numbers check (`numbers_check`,
`numbers_calculate`) does that, and the user can ask for it.

1. `open_source` with the file's absolute path and `language`; keep `work_dir`. If it returns
   `check` (a bibliography found by its form, PDF notes, an abstract no heading ended, corrections),
   look at those parts in `structure.md` and correct them with `source_structure` if wrong before
   going on.
2. `references_check` with `work_dir` and `language`. Read `issues` and `entries`
   (each has a `referenceId`, such as `ref-0012`, shown to the user as `R12`).
3. For the entries worth checking, call `references_lookup`. Calling it again repeats the request,
   for example after a network failure or with the other provider or search mode. A record also
   shows retractions, expressions of concern and corrections (Crossref, including the Retraction
   Watch Database, and OpenAlex), so look up every entry when the user wants retracted citations
   found.
4. When a candidate is clearly the cited work, `references_choose_identity` records it with a reason.
5. `references_check` again refreshes `references/report.md` in the work folder and returns
   `summary`: retraction, concern and correction notices first, then format issues and the
   looked-up entries without a single matching record, with counts for the rest. Show it to the user exactly as returned and do not expand it.

## Reading the results

- `matching_record`: title and DOI (or author and year) match a record. This is not proof of the
  cited source's content or that it supports the claim.
- `metadata_difference`: a record was found but a field differs (author name, year).
- `candidate_only`, `ambiguous`, `unresolved`, `not_checked`: no single matching record. A missing
  or failed record is not proof that a reference is fabricated or does not exist.
- `notices`: a retraction, expression of concern or correction on a record that could be the cited
  work. Only looked-up entries are checked, and a record without a notice may still have one that
  is not indexed. Citing a retracted work is not always wrong (a paper may discuss the
  retraction); say what the notice is and let the user judge.
- Parsing may miss or merge entries; `boundaryUnverified` entries are provisional paragraphs.

Lookups send bibliography text or DOIs to Crossref or OpenAlex.

Tool names here are the article-review MCP server's. Some agents show them with a prefix, such as
`mcp__article-review__open_source`.

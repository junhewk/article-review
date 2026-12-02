---
name: reporting-checklist
description: Check a local manuscript against a reporting guideline (보고 지침 점검): CONSORT 2025, PRISMA 2020, STROBE, PRISMA-ScR, COREQ or SRQR, plus declarations (ethics approval, consent, conflicts, funding, data availability, registration). Use when the user asks whether a paper or manuscript file reports what CONSORT, PRISMA, STROBE, COREQ, SRQR or a reporting checklist requires.
---

# Reporting checklist

The article-review tools map each item of a reporting guideline to where the source reports it.
An item is recorded as **found** (with passages the reading tools issued, optionally narrowed to an
excerpt), **not found** (with where you looked) or **not applicable** (with why). The server
checks every passage against the source; it does not judge whether the reporting is adequate.

Item topics and "look for" lines are short wording written for this tool, not the official
item text. When an item is borderline, say so in the note; the official checklist and its
explanation paper govern.

## Choosing the guideline

| Study | Guideline |
| --- | --- |
| Randomised trial | `consort-2025` |
| Systematic review (with or without meta-analysis) | `prisma-2020` |
| Observational: cohort, case-control, cross-sectional | `strobe` |
| Scoping review | `prisma-scr` |
| Qualitative study with interviews or focus groups | `coreq` |
| Other qualitative research | `srqr` |

If none fits (an argumentative essay, a case report, a protocol), tell the user rather than
forcing one.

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
   `check`, correct a misplaced abstract or bibliography with `source_structure`.
2. `checklist_start` with `work_dir`, `guideline` and `language`. Keep `checklist_dir` and the items.
3. For each item, find where it is reported: `checklist_outline` and `checklist_read` group by
   group, or `source_search` for a term (such as "registered", "consent", "blinded", "saturation")
   and then `checklist_read` with that `block`. Only selections from `checklist_read` count as
   evidence.
4. `checklist_record` for each item:
   - `found`: `evidence` with the selection IDs, each with an `excerpt` copied from it when only
     part of the passage reports the item (case, dash and quote forms may differ; the server keeps
     the source's own text);
   - `not_found`: a `note` saying where you looked;
   - `not_applicable`: a `note` saying why (for example, no blinding in an open-label trial still
     needs reporting, so it is not "not applicable").
   Recording an item again replaces its record. A refused call says what to fix.
5. `checklist_status` returns `summary`: counts and the items not found. Show it to the user
   exactly as returned; `report.md` in `checklist_dir` has every item with its passages.

"Not found" means you did not find it, not that the manuscript omits it; supplementary files,
registrations and figures are not read.

The source text goes to the model running this agent; the checklist tools send nothing anywhere.

Tool names here are the article-review MCP server's. Some agents show them with a prefix, such as
`mcp__article-review__open_source`.

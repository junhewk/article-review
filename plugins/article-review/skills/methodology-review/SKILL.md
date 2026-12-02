---
name: methodology-review
description: Review a local manuscript's methods (방법론 검토) under one study profile (quantitative, qualitative-study, systematic-review, scoping-review, narrative-review), reconstructing each unit's methods from the source before appraising them. Use when the user asks for a methods or methodology review of a local paper or manuscript file.
---

# Methodology review

Same unit-by-unit tools as the section review, under a study profile that sets which criteria apply.
Each attempt first freezes a source-bound reconstruction of the unit's methods
(`save_method_reconstruction`); criticism must rest on facts in that reconstruction. The review
itself has no calculator, data replay or fetching of cited papers; to recompute reported
statistics, use the numbers check (`numbers_check`, `numbers_calculate`, skill `numbers-check`),
and for a reporting guideline the checklist tools (skill `reporting-checklist`).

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
2. `methodology_start` with `work_dir`, `profile` and `language`. Choose the profile that matches
   the study; a different profile is a separate review in its own folder
   (`<work_dir>/methodology/<profile>/`).
3. For each unit, in any order: `review_open_unit`, then through `review_step`:
   - `read_segment` first, and context reads as needed;
   - `save_method_reconstruction` once per attempt;
   - `save_candidate` for each concrete concern, with a one-line `title` (at most 120 characters,
     240 in English), its criterion, method consequence and classifications;
   - `link_candidate` for recurrence;
   - `finish_segment`.

   Earlier completed units' reconstructed source passages arrive as context in later attempts.
4. `review_finish` closes the traversal.

A subagent per unit keeps contexts apart, as in the section review.

## Results

`review_finish` (and `review_units` along the way) returns `summary`: one line per candidate with
its unit, title, criterion and kind. Show it to the user exactly as returned and do not expand it.

`report.md` in the profile's folder lists candidates with their criterion, method consequence,
target, method evidence and counterevidence, and labels (`support`, `authorAnswerStatus`,
`reporting_gap` coverage, possible recurrence). A reporting gap means "not located in the recorded
reading", not "not done". A not-applicable or not-assessable unit is a valid result.

The source text goes to the model running this agent.

Tool names here are the article-review MCP server's. Some agents show them with a prefix, such as
`mcp__article-review__open_source`.

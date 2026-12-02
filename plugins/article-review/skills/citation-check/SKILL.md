---
name: citation-check
description: Check whether a local manuscript's claims match the works they cite (인용 내용 대조): link exact citing claims to references, find the cited works' records and sources at fixed scholarly APIs, and compare each claim's components with passages actually read. Experimental. Use when the user asks whether citations support or misrepresent their sources.
---

# Citation-content check (experimental)

The article-review tools run the citation check in three stages, which you drive. In each stage the
task's contract and the packaged `reference-review` skill govern the tools.

1. **Index.** Read the manuscript and link each exact citing claim to its bibliography entries
   (`propose_reference_link`), then `finish_reference_task`. Every recognized citation block needs
   a submitted link, or a stated reason why not.
2. **Prepare** (one link at a time). Resolve each cited work's record and sources. When a tool
   reserves a lookup, the server makes that one request to a fixed scholarly API (Crossref, PubMed
   and PMC, Europe PMC, OpenAlex, DataCite, arXiv, bioRxiv/medRxiv, Unpaywall) and returns what it
   found. Follow `acquisition.nextActions` until none remain, then `finish_reference_preparation`.
3. **Assess.** Freeze the claim's components from the manuscript, read the cited source, and save
   one comparison per component (`save_reference_assessment`). If the cited work's record carries
   `notices` (a retraction, an expression of concern, a correction), say so in the assessment's
   limits; the summary marks it on the link. A question is optional and only for
   a concrete doubt.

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

1. `open_source` (if it returns `check`, correct a misplaced bibliography or notes with
   `source_structure`), then `citations_start` with `work_dir` and `language`. Keep `citations_dir`.
2. `citations_status` shows the links, what is prepared or assessed, any open checkpoint, and a
   suggested next step.
3. `citations_task` opens a stage (`index`, or `prepare`/`assess` with `link_id`). It returns
   `task_id`, the contract, the skill and the packet. Call the task's tools with `citations_step`.
4. **Checkpoints.** When identity is unclear or no full text could be obtained, the job waits. Ask
   the user, then answer with `citations_checkpoint`:
   - `choose_identity` with a `candidate_id`;
   - `attach_pdf` with a `reference_id` and the absolute path of a PDF the user supplies;
   - `use_available` to compare with the sources at hand (for example the abstract);
   - `defer` or `stop`.

   Each answer needs a reason.
5. `citations_leave_unchecked` skips a link with a reason. `citations_finish` closes the job.

`citations_status` and `citations_finish` return `summary`: one line per link with its references,
the start of the claim and the outcome. Show it to the user exactly as returned and do not expand
it. `citations/report.md` in the work folder shows each link's claim, references and comparison.

## Reading the results

- Comparisons rest only on passages actually read. Missing, unobtained or abstract-only text is not
  a contradiction.
- `verdict` per component (`supported`, `partial`, `contradicted`, `unresolved`) is a model
  judgment.
- A question that depends on the model's own reading of an ambiguous manuscript passage is
  labelled "rests on a model-resolved manuscript meaning".
- Open-access locations returned by Unpaywall are listed but never fetched by the server.

Lookups send bibliography details and identifiers to those APIs. The manuscript text goes to the
model running this agent.

Tool names here are the article-review MCP server's. Some agents show them with a prefix, such as
`mcp__article-review__open_source`.

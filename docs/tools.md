# Tools

The article-review MCP server's tools, written from the server itself (`corepack pnpm docs:tools`). Agents that read the
skills in `plugins/article-review/skills/` get the workflows there; this list is for other MCP clients.

## Source

### `open_source`

Open a local source file (PDF, DOCX, XLSX, Markdown, text, DOC, HWP or HWPX) and return its work folder, which every other tool takes, with a summary of the structure found (headings, abstract, notes, bibliography, page furniture) for when the user asks about it, and check: the parts that rest on inference or corrections. The folder sits beside the source; opening the same unchanged file again reuses it. If the file changed, the old folder is kept under a new name and a fresh one is made. Nothing is sent anywhere.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | string | yes | Absolute path to the source file. |
| `language` | one of `ko`, `en` |  | Language of the summaries, reports and model-written prose: en (the default), or ko when the user writes in Korean or asks for Korean. Quotations stay in the source's language. |

### `source_structure`

Show or correct the source's structure, which every module reads: where the abstract, body, notes and bibliography are, which blocks are headings, and what is left out (page furniture). structure.md lists every block with its ID. Each correction sets a section, the heading mark, or both on a range of blocks (from–to, in reading order) and is applied after detection, in order; reset drops earlier corrections. A section or methodology review begun before a correction is kept and a new one starts at its next section_start or methodology_start.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `work_dir` | string | yes | The work_dir returned by open_source. |
| `corrections` | list of object (`from`, `to`, `section`, `heading`) |  |  |
| `reset` | boolean |  | Drop earlier corrections before applying these. |
| `language` | one of `ko`, `en` |  | Language of the summaries, reports and model-written prose: en (the default), or ko when the user writes in Korean or asks for Korean. Quotations stay in the source's language. |

### `source_read`

Read the source's blocks from one block ID on (up to 40 blocks or about 20,000 characters), each with its ID, locator, kind, part (abstract, body, notes, references, excluded) and full text. For finding values to check (numbers_calculate) and places to correct (source_structure); the review modules have their own reading tools.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `work_dir` | string | yes | The work_dir returned by open_source. |
| `from` | string | yes | First block ID (seg-…). |
| `to` | string |  | Last block ID; at most 40 blocks are returned. |

### `source_search`

Find blocks whose text contains a phrase (case and spacing ignored), such as "Table 2", "SD" or a name. Returns block IDs with a short excerpt; read them in full with source_read.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `work_dir` | string | yes | The work_dir returned by open_source. |
| `text` | string | yes | The phrase to find. |
| `limit` | integer |  | At most this many blocks (default 20). |

## Argument draft

### `draft_start`

Begin a provisional, source-linked draft of the source's main argument. Returns draft_dir and the drafting instructions for the draft_* tools. Nothing is sent anywhere by this tool.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `work_dir` | string | yes | The work_dir returned by open_source. |
| `language` | one of `ko`, `en` |  | Language of the summaries, reports and model-written prose: en (the default), or ko when the user writes in Korean or asks for Korean. Quotations stay in the source's language. |

### `draft_outline`

List grouped source windows for navigation; no read credit.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `draft_dir` | string | yes | The draft_dir returned by draft_start. |
| `after` | string or null | yes | Use null to start; otherwise copy the offered nextCursor exactly. Never use an empty string. |

### `draft_read_group`

Read a bounded source page and obtain exact task-local selectors. Use after:null to start each group, then follow every nextCursor.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `draft_dir` | string | yes | The draft_dir returned by draft_start. |
| `groupId` | string | yes |  |
| `after` | string or null | yes | Use null for the first page of this group; otherwise copy its nextCursor exactly. |

### `draft_reading_status`

Report which source windows still need reading; no reading credit.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `draft_dir` | string | yes | The draft_dir returned by draft_start. |

### `draft_submit`

Save the provisional argument draft; a later submission replaces it. Submission does not establish correct or complete logic. The result records how much of the source was read. Fields are the draft itself; selectionIds must be ones draft_read_group issued in this draft.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `draft_dir` | string | yes | The draft_dir returned by draft_start. |
| `problem` | object (`statement`, `selectionIds`) | yes |  |
| `steps` | list of object (`id`, `role`, `claimType`, `statement`, `attribution`, `conditions`, `qualifications`, `selectionIds`) | yes |  |
| `connections` | list of object (`id`, `from`, `to`, `kind`, `explanation`, `inference`, `attribution`, `selectionIds`) | yes |  |
| `supportingMaterial` | list of object (`id`, `kind`, `title`, `summary`, `targetStepIds`, `selectionIds`) | yes |  |
| `mainConclusionId` | string | yes |  |
| `scope` | string | yes |  |
| `limits` | string | yes |  |

### `draft_finish_incomplete`

Record concrete source limitations when no usable draft can be submitted.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `draft_dir` | string | yes | The draft_dir returned by draft_start. |
| `scope` | string | yes |  |
| `limits` | string | yes |  |

## Section and methodology review

### `section_start`

Start (or continue) a section review of the source's prose: local inconsistencies, shifts of concept, actor or scope, unlicensed local inferences and consequential ambiguity, unit by unit. Returns review_dir and the units.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `work_dir` | string | yes | The work_dir returned by open_source. |
| `language` | one of `ko`, `en` |  | Language of the summaries, reports and model-written prose: en (the default), or ko when the user writes in Korean or asks for Korean. Quotations stay in the source's language. |

### `methodology_start`

Start (or continue) a methodology review under one study profile: reconstruct each unit's methods from the source, then appraise them against the profile's criteria. Returns review_dir and the units.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `work_dir` | string | yes | The work_dir returned by open_source. |
| `profile` | one of `quantitative`, `qualitative-study`, `systematic-review`, `scoping-review`, `narrative-review` | yes | The study profile. |
| `language` | one of `ko`, `en` |  | Language of the summaries, reports and model-written prose: en (the default), or ko when the user writes in Korean or asks for Korean. Quotations stay in the source's language. |

### `review_units`

List the review's units with how many attempts each has and which are complete, and a short summary of the candidates so far.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `review_dir` | string | yes | The review_dir returned by section_start or methodology_start. |

### `review_open_unit`

Open one unit (any order; opening again starts a new attempt). Returns attempt_id, the attempt's contract (system text and tools with their parameter schemas), the packaged skill and the packet. Use review_step for the tools.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `review_dir` | string | yes | The review_dir returned by section_start or methodology_start. |
| `unit_id` | string | yes |  |

### `review_step`

Call one of an open attempt's tools (read_segment, read_passages, document_outline, search_source, save_method_reconstruction, save_candidate, link_candidate, finish_segment) with its parameters.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `review_dir` | string | yes | The review_dir returned by section_start or methodology_start. |
| `attempt_id` | string | yes |  |
| `tool` | string | yes |  |
| `params` | object | yes | The tool's parameters, per the contract. |

### `review_finish`

Close the current traversal (complete when every unit has a completed attempt, otherwise stopped), write the report and return a one-line-per-candidate summary to show the user. A later section_start or methodology_start begins a new traversal over all units.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `review_dir` | string | yes | The review_dir returned by section_start or methodology_start. |

## References

### `references_check`

Parse the source's bibliography and report local format and consistency checks (numbering, links between citations and entries, duplicates, DOI syntax) and, for each entry, what earlier lookups found. Makes no network request. Writes references/report.md and report.json and returns a short summary to show the user.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `work_dir` | string | yes | The work_dir returned by open_source. |
| `language` | one of `ko`, `en` |  | Language of the summaries, reports and model-written prose: en (the default), or ko when the user writes in Korean or asks for Korean. Quotations stay in the source's language. |

### `references_lookup`

Look up one bibliography entry's record at Crossref or OpenAlex, from a URL built from the saved entry (its DOI first, or its text with search_mode bibliography). One HTTPS request; calling again repeats it. Returns the candidates and how their title, DOI, authors and year compare with the entry.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `work_dir` | string | yes | The work_dir returned by open_source. |
| `reference_id` | string | yes | A referenceId from references_check, such as ref-0003. |
| `provider` | one of `crossref`, `openalex` |  | Default crossref. |
| `search_mode` | one of `doi_first`, `bibliography` |  | Default doi_first. |

### `references_choose_identity`

Record which looked-up candidate is the work the entry cites, with the reason. Used by the citation-content check.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `work_dir` | string | yes | The work_dir returned by open_source. |
| `reference_id` | string | yes | A referenceId from references_check, such as ref-0003. |
| `lookup_id` | string | yes |  |
| `candidate_key` | string | yes |  |
| `reason` | string | yes |  |

## Citation check

### `citations_start`

Start (or continue) the experimental citation-content check: index citing claims, prepare each cited work's sources at fixed scholarly APIs, and compare the claim with passages actually read. Returns citations_dir.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `work_dir` | string | yes | The work_dir returned by open_source. |
| `language` | one of `ko`, `en` |  | Language of the summaries, reports and model-written prose: en (the default), or ko when the user writes in Korean or asks for Korean. Quotations stay in the source's language. |

### `citations_status`

The job's links (citing claim and reference IDs) with what is prepared, assessed, left unchecked or deferred, any open checkpoint, the next suggested step, and a one-line-per-link summary to show the user. Rewrites citations/report.md.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `citations_dir` | string | yes | The citations_dir returned by citations_start. |

### `citations_task`

Open a stage: index (no link_id), prepare or assess (with link_id). Returns task_id, the stage's contract (system text and tool schemas), the packaged skill and the packet. Use citations_step for the tools.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `citations_dir` | string | yes | The citations_dir returned by citations_start. |
| `stage` | one of `index`, `prepare`, `assess` | yes |  |
| `link_id` | string |  |  |

### `citations_step`

Call one of an open task's tools with its parameters. When the tool reserves a scholarly lookup, the server makes that one fixed request, saves the raw reply and returns what it found.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `citations_dir` | string | yes | The citations_dir returned by citations_start. |
| `task_id` | string | yes |  |
| `tool` | string | yes |  |
| `params` | object | yes | The tool's parameters, per the contract. |

### `citations_checkpoint`

Answer an open checkpoint: choose_identity (candidate_id), attach_pdf (reference_id and an absolute PDF path the user supplied), defer, use_available (narrow to the sources at hand) or stop, each with a reason. The job resumes when the answer changes what is available.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `citations_dir` | string | yes | The citations_dir returned by citations_start. |
| `action` | one of `choose_identity`, `attach_pdf`, `defer`, `use_available`, `stop` | yes |  |
| `reason` | string | yes | Why this answer; kept with the record. |
| `candidate_id` | string |  |  |
| `reference_id` | string |  |  |
| `path` | string |  | Absolute path to a local PDF of the cited work. |

### `citations_leave_unchecked`

Record that one link will not be compared, with the stage and reason.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `citations_dir` | string | yes | The citations_dir returned by citations_start. |
| `link_id` | string | yes |  |
| `stage` | one of `index`, `prepare`, `assess` | yes |  |
| `reason` | string | yes | Why the link is left unchecked. |

### `citations_finish`

Close the job (complete, stopped or failed), write the report and return a one-line-per-link summary to show the user. citations_start later begins a new job.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `citations_dir` | string | yes | The citations_dir returned by citations_start. |
| `status` | one of `complete`, `stopped`, `failed` | yes |  |
| `error` | string |  |  |

## Numbers check

### `numbers_check`

Recompute the statistics the source prints in recognisable forms: p values from test statistics (t, F, χ², r, z), percentages from counts, and ratio estimates (OR, RR, HR) against their confidence intervals. Returns a summary of what disagreed, to show the user, and writes numbers/report.md with every check. Calling it again rescans and keeps requested calculations.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `work_dir` | string | yes | The work_dir returned by open_source. |
| `language` | one of `ko`, `en` |  | Language of the summaries, reports and model-written prose: en (the default), or ko when the user writes in Korean or asks for Korean. Quotations stay in the source's language. |

### `numbers_calculate`

Check numbers the scan cannot pair, such as a mean and its n in a table. Give the kind, each value exactly as printed, and the blocks (seg-…) where they are printed; the server confirms every value appears there and computes. grim: mean, n (items for a multi-item scale); grimmer: mean, sd, n; percent: count, total, percent; sum: parts, total; test_p: test (t, F, chi2, r, z), statistic, df, p, comparison; ratio_ci: estimate, lower, upper, and optionally p and comparison; two_by_two: events1, total1, events2, total2 and at least one printed estimate (odds ratio), statistic (χ²) or p, optionally lower, upper and comparison; power_two_proportions: percent1, percent2, n (per group), power, alpha as printed.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `work_dir` | string | yes | The work_dir returned by open_source. |
| `kind` | one of `grim`, `grimmer`, `percent`, `sum`, `test_p`, `ratio_ci`, `two_by_two`, `power_two_proportions` | yes |  |
| `values` | object (`mean`, `sd`, `n`, `count`, `total`, `percent`, `statistic`, `p`, `estimate`, `lower`, `upper`, `events1`, `total1`, `events2`, `total2`, `percent1`, `percent2`, `power`, `alpha`, `parts`, `df`, `test`, `comparison`) | yes |  |
| `blocks` | list of string | yes | The block IDs where the values are printed. |
| `items` | integer |  | grim: the number of items a scale score sums (default 1). |
| `label` | string |  | Where the values come from, such as "Table 2, control group". |
| `language` | one of `ko`, `en` |  | Language of the summaries, reports and model-written prose: en (the default), or ko when the user writes in Korean or asks for Korean. Quotations stay in the source's language. |

## Reporting checklists

### `checklist_start`

Open (or continue) a reporting-guideline checklist for the source: CONSORT 2025 (randomised trials), PRISMA 2020 (systematic reviews), STROBE (observational studies), PRISMA-ScR (scoping reviews), COREQ (interviews and focus groups) or SRQR (qualitative research), each followed by the declarations it lacks (ethics approval, consent, conflicts, funding, data, registration). Returns checklist_dir and the items with what to look for.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `work_dir` | string | yes | The work_dir returned by open_source. |
| `guideline` | one of `consort-2025`, `prisma-2020`, `strobe`, `prisma-scr`, `coreq`, `srqr` | yes | The guideline that fits the study design. |
| `language` | one of `ko`, `en` |  | Language of the summaries, reports and model-written prose: en (the default), or ko when the user writes in Korean or asks for Korean. Quotations stay in the source's language. |

### `checklist_outline`

The source's reading groups (IDs, titles, first and last block); after: null, then nextCursor.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `checklist_dir` | string | yes | The checklist_dir returned by checklist_start. |
| `after` | string or null | yes |  |

### `checklist_read`

Read one reading group, or the group holding a block (from source_search), page by page: each passage comes with a selectionId for checklist_record. after: null, then nextCursor.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `checklist_dir` | string | yes | The checklist_dir returned by checklist_start. |
| `group_id` | string |  | A reading group ID from checklist_outline. |
| `block` | string |  | Or a block ID (seg-…): read the group that holds it. |
| `after` | string or null |  |  |

### `checklist_record`

Record one item: found (evidence: selection IDs from checklist_read, each optionally with an excerpt copied from it; case, dash and quote forms may differ, and the source's own text is kept), not_found (note: where you looked) or not_applicable (note: why). Recording an item again replaces it.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `checklist_dir` | string | yes | The checklist_dir returned by checklist_start. |
| `item` | string | yes | The item ID, such as 12a or D2. |
| `status` | one of `found`, `not_found`, `not_applicable` | yes |  |
| `evidence` | list of object (`selection`, `excerpt`) |  |  |
| `note` | string |  |  |

### `checklist_status`

Rewrite report.md and return the summary to show the user: counts by status and the items not found.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `checklist_dir` | string | yes | The checklist_dir returned by checklist_start. |
| `language` | one of `ko`, `en` |  | Language of the summaries, reports and model-written prose: en (the default), or ko when the user writes in Korean or asks for Korean. Quotations stay in the source's language. |

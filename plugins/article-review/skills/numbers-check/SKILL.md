---
name: numbers-check
description: Check the numbers a local manuscript reports (통계 수치 점검): p values recomputed from test statistics, percentages from counts, ratio confidence intervals, and GRIM, GRIMMER, sums and other checks on table values. Use when the user asks to check the statistics, p values, numbers or tables of a local paper or manuscript file.
---

# Numbers check

The article-review tools recompute reported numbers without a model. Two layers:

- **Scan** (`numbers_check`): the server finds statistics printed in recognisable forms and
  recomputes them: p values from t, F, χ², r and z with their degrees of freedom (allowing for the
  statistic's rounding, two-tailed for t, r and z), percentages from counts ("12/40 (30%)"), and
  ratio estimates (OR, RR, HR) against their confidence intervals and p values.
- **Requested calculations** (`numbers_calculate`): for numbers the scan cannot pair, mostly in
  tables. You give the values exactly as printed and the blocks they are printed in; the server
  confirms each value appears there and computes.

Do not compute anything yourself: no code, no calculator, no arithmetic of your own offered as a
check. Every number in your reply comes from these tools. If no calculation kind fits a number,
say it cannot be checked here.

## Workflow

`language` is `en` unless the user writes in Korean or asks for Korean; then it is `ko`. Pass the
same value to every call, `open_source` included.

**Showing results.** Every summary a module returns goes at the start of your reply, exactly as
returned: the same lines and markdown, nothing changed, reordered or left out. `open_source`'s
summary is shown only when the user asks about the source's structure; when part of the structure
needs checking, the module summaries carry a "Structure to check" line. Your own explanation, if
any, comes after the summary, briefly.

1. `open_source` with the file's absolute path and `language`; keep `work_dir`. If it returns
   `check`, correct a misplaced bibliography or notes with `source_structure`.
2. `numbers_check` with `work_dir` and `language`.
3. Find the tables and results the scan cannot pair: `source_search` (for example "Table", "SD",
   "mean", "n =", "%") and `source_read` for the blocks around them. For each check worth making,
   call `numbers_calculate` with `kind`, `values` (strings exactly as printed), `blocks` and a short
   `label` saying where the values come from:
   - `grim`: `mean`, `n` (and `items` when a score sums several items). Only for whole-number
     data: counts, single Likert items, or scale sums with a known number of items.
   - `grimmer`: `mean`, `sd`, `n`, for single-item whole-number data.
   - `percent`: `count`, `total`, `percent`.
   - `sum`: `parts` and `total` (a row or column and its printed total).
   - `test_p`: `test` (`t`, `F`, `chi2`, `r`, `z`), `statistic`, `df`, `p`, `comparison`.
   - `ratio_ci`: `estimate`, `lower`, `upper`, and optionally `p` and `comparison`.
   - `two_by_two`: `events1`, `total1`, `events2`, `total2` (two groups' counts) and at least one of
     the printed `estimate` (odds ratio), `statistic` (χ²) or `p`; `lower`, `upper` optional. The
     server computes the crude odds ratio with its interval and χ² with and without Yates's
     correction; an adjusted estimate need not match the crude table.
   - `power_two_proportions`: `percent1`, `percent2`, `n` (per group), `power`, `alpha`, as the
     sample-size statement prints them.
   A refused call says what to fix (usually a value not printed as given); fix it and call again.
4. `numbers_check` again returns `summary`. Show it to the user exactly as returned; the details
   are in `numbers/report.md`.

## Reading the results

- `inconsistent`: the printed numbers cannot all be right together. Typos, rounding, a one-tailed
  test, a corrected or adjusted analysis and a misread table all produce this; it is a question
  for the authors, not evidence of misconduct.
- `changes significance at .05`: the recomputed p falls on the other side of .05.
- `off-centre interval`: a ratio is not at the centre of its interval on the log scale. Exact or
  profile intervals need not be centred; check the methods before raising it.
- `not informative`: the check cannot decide (GRIM with n × items ≥ 10^decimals, for example).
- p values printed without a test statistic are counted, not checked. Nothing found is not proof
  that every number is right.

The source text goes to the model running this agent; the numbers check itself sends nothing
anywhere.

Tool names here are the article-review MCP server's. Some agents show them with a prefix, such as
`mcp__article-review__open_source`.

# Evaluating in an agent

Tests show what the server returns. Whether a module works is decided where a user meets it: in
an agent's own interactive UI, with a model choosing the calls. Run this after changing a skill, a
summary, a tool or a kernel, and when trying a new agent or model.

## Sources

- **`test/fixtures/eval/trial.md`**: a synthetic randomised trial with planted errors (below).
  `src/plugin/evaluation.test.ts` checks that the server finds what it should in it, so an agent
  run is judged against a known answer.
- **A published paper that cites in footnotes**, as a PDF kept outside the repository. It
  exercises the PDF structure pass: running heads and footers, notes at the foot of pages, raised
  note numbers, references read from notes, and lookups.
- Never a real manuscript under review (see AGENTS.md).

### What trial.md plants

| Where | Printed | Recomputed | Found by |
| --- | --- | --- | --- |
| Results, t test | t(118) = 2.10, p = .38 | p 0.037–0.038 | scan: changes significance at .05 |
| Results, exit survey | 12/40 (35%) | 30% | scan |
| Table 1, usual care, women | 29 (49.2) | 48.3% | `percent` |
| Table 1, usual care, missed visits | mean 1.51, n 60 | no whole total gives 1.51 | `grim` |
| Results, unadjusted comparison | χ2(1) = 2.31, p = .13 | χ² 2.23, p 0.136 from the counts | `two_by_two` |
| Abstract and Results, odds ratio | 0.51 (95% CI 0.27–0.96), p = .04 | crude 0.52 (0.22–1.23); no adjustment reported | `two_by_two` (with its note) |
| Methods, sample size | 60 per group for 80% power | 68% (80 per group needed) | `power_two_proportions` |
| References | numbered list, cited by author and year | — | reference check: both entries uncited |
| Reporting | no data sharing, patient involvement, harms definition, recruitment dates, missing-data handling, delivery or concomitant care | — | CONSORT: not found |

Correct neighbours are there too (the reminder group's 1.47 and 32 (53.3), 11/60 (18%), 18/60
(30%), the odds ratio's interval and its p): a run that flags them has gone wrong.

## Procedure

1. Build and pack: `corepack pnpm build`, then `npm pack`.
2. In a scratch folder on the test machine, remove any earlier install
   (`./node_modules/.bin/article-review remove <agent>`), delete earlier work folders
   (`*.article-review`) and session exports, then install the tarball
   (`npm install --prefix . ./article-review-X.Y.Z.tgz`) and register it
   (`./node_modules/.bin/article-review connect <agent> --local`).
3. Start the agent's interactive UI in a terminal the owner can watch. Use a new conversation for
   each request. Ask before using a shared model server.
4. Type each request as a user would:
   - `<footnote paper>.pdf 참고문헌을 점검하고, 앞의 세 항목은 서지 조회까지 해 줘.`
   - `Check the statistics and the tables in <path>/trial.md.`
   - `Go through the CONSORT checklist for <path>/trial.md.`
5. After each, export the session (for dsh-tui, `/export`) and judge from the export: the tool
   calls, any rejected calls, and the reply's text. A screen capture shows only the tail.

## What to expect

| Request | The server's part | The agent's part |
| --- | --- | --- |
| References (Korean) on the footnote paper | Reply starts with the reference summary as returned, in Korean, with its "구조 확인 필요" line about notes read from the PDF; references read from notes; parallel lookups complete without 429 failures; a book review's record is a field difference (first author), not a match | Which entries to look up; whether to record an identity |
| Numbers on trial.md | Reply starts with the numbers summary as returned; the scan's two findings; no "Structure to check" line | Finds the table, 2×2 and sample-size errors with `numbers_calculate`; runs no code of its own |
| CONSORT on trial.md | Reply starts with the checklist summary as returned; 44 items | Records every item; "not found" includes at least 4, 8, 10, 15, 16b, 19, 21c, 21d, 23a, 24a and 24b; items such as 12b, 20a, 22b, 27 and 28 are judgment calls |

A model's wrong call arguments (a misspelt field, a missing `status`) are the agent's to fix from
the error message, and its commentary after the summary is its own; neither is a plugin defect.

## Last run

December 2026, dsh-tui with Qwen3.8-Flash-Next served locally:

| Request | Time | Result |
| --- | --- | --- |
| References (Korean), footnote paper | 48 s | Summary first with the structure line; 3 lookups, no 429; the book review a field difference |
| Numbers, trial.md | 80 s | 20 checks; every planted error found through the server's calculations; no code run by the agent |
| CONSORT, trial.md | 128 s | 44 of 44 items, no rejected calls; summary first |

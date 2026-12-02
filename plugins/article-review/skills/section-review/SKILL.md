---
name: section-review
description: Review a local manuscript's prose unit by unit (구간별 검토) for local inconsistencies, shifts of concept, actor or scope, unlicensed local inferences and consequential ambiguity, with every finding tied to source passages. Use when the user asks for a section, prose, consistency or close-reading review of a local paper or manuscript file.
---

# Section review

The article-review tools split the source's prose into units (up to about 6,000 characters,
headings respected; references, tables and figures left out) and give each opened unit a contract:
system text, a packaged skill, tools and task-local selectors. Every finding saved is a candidate
question tied to exact passages, shown with the model's own labels.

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
2. `section_start` with `work_dir` and `language`. It returns `review_dir` and the
   units.
3. For each unit you want reviewed, in any order:
   - `review_open_unit` returns `attempt_id`, `contract` (system text and tool schemas), `skill`
     and `packet`. Follow the contract's system text and the skill for this unit.
   - Call the unit's tools through `review_step` (`tool`, `params`): `read_segment` first, then
     `read_passages`, `search_source` or `document_outline` for context, `save_candidate` for each
     concrete issue (its `title` is one line: at most 120 characters, 240 in English), `link_candidate` for recurrence or an author's answer, and `finish_segment`.
   - A rejected step says what to fix; fix it and call again.
4. Open a unit again for a fresh attempt; earlier attempts and their findings stay.
5. `review_finish` closes the traversal: `complete` when every unit has a completed attempt,
   otherwise `stopped`. `section_start` later starts a new traversal over all units.

Each unit works best in its own context. In Claude Code, a subagent per unit, given `review_dir`,
the unit id and this skill, keeps one unit's reading from shaping another.

## Results

`review_finish` (and `review_units` along the way) returns `summary`: one line per candidate with
its unit, title and labels. Show it to the user exactly as returned and do not expand it; the
details are in the report.

`<work_dir>/section/report.md` lists the candidates by unit: question, reason, why it matters, the
strongest author answer, the target and evidence passages, and labels (`support`,
`authorAnswerStatus`, ownership, possible recurrence). Labels are classifications, not verdicts. An
empty unit is a valid result and does not show the prose is free of problems. `state.json` holds
the full record.

The source text goes to the model running this agent.

Tool names here are the article-review MCP server's. Some agents show them with a prefix, such as
`mcp__article-review__open_source`.

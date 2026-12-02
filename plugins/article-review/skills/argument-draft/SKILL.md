---
name: argument-draft
description: Draft a source-linked reconstruction of a paper's main argument (논증 재구성 초안, 논증도) in premise-conclusion form. Use when the user asks to diagram, map, outline or reconstruct the argument or reasoning of a local paper, article or manuscript file (PDF, DOCX, XLSX, Markdown, text, DOC, HWP, HWPX).
---

# Argument draft

The article-review tools read a local source through bounded windows and save a draft of the
author's main argument in premise-conclusion form: one-line propositions, joint connections,
conditions, qualifications and named examples or objections, each tied to exact source passages. The server resolves every
quotation from the selectors it issued and checks IDs, links and capacities. It does not judge
whether the reconstruction is right.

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
2. Call `draft_start` with `work_dir` and `language`.
   Its `instructions` are the drafting guide; follow them unless the user asks for something else.
3. Call `draft_outline` with `after: null` (follow `nextCursor` if present).
4. Read with `draft_read_group`: `after: null`, then each `nextCursor` exactly as given. Reading
   the whole paper usually gives the best draft; `draft_reading_status` shows what is unread.
5. Call `draft_submit` with the whole draft. Write the problem and every premise and conclusion
   as one line (a single sentence, at most 120 characters; 240 in English) and give each
   supporting material a short `title`; details go in conditions, qualifications or the
   material's `summary`. Attach only the few thought experiments and analogies the argument relies
   on. Use only `selectionIds` that `draft_read_group` issued in this draft. Steps, connections and
   supporting material have capacities (16/32/12).
6. If a call is rejected, its `error` says what to fix; fix it and call again. Nothing ends the
   draft. Submitting again replaces the saved files.
7. If the source cannot support a usable draft, `draft_finish_incomplete` records why.

Reading a long paper takes many calls. In Claude Code a subagent given the path, the language and
this skill keeps that reading out of the main conversation.

## Outputs

`draft_submit` returns `summary`: one numbered line per premise, conclusion and named thought
experiment or analogy, premises first. A conclusion is marked `∴` with the lines it rests on
(`← 1, 2, 4`). Objections and replies are not in the summary. Show `summary` to the user exactly as returned (it is plain text that also reads as
markdown) and do not expand it in the conversation. Point to the full draft instead:

- `draft.md`: the same lines with each conclusion's derivation, conditions, qualifications, the
  objections and replies aimed at it, other attached material, exact source passages, limits and
  scope.
- `backbone.json`: the full record.

Drafts live in `<work_dir>/argument/draft-N/`; a new `draft_start` makes another.

The source text goes to the model running this agent.

Tool names here are the article-review MCP server's. Some agents show them with a prefix, such as
`mcp__article-review__open_source`.

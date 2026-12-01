---
name: argument-draft
description: Draft a source-linked reconstruction of a paper's main argument (논증 재구성 초안, 논증도) with a diagram. Use when the user asks to diagram, map, outline or reconstruct the argument or reasoning of a local paper, article or manuscript file (PDF, DOCX, XLSX, Markdown, text, DOC, HWP, HWPX).
---

# Argument draft

The articlereviewer tools read a local source through bounded windows and save a draft of the
author's main argument: full propositions, joint connections, conditions, qualifications and
attached examples or objections, each tied to exact source passages. The server resolves every
quotation from the selectors it issued and checks IDs, links and capacities. It does not judge
whether the reconstruction is right.

## Workflow

1. Call `open_source` with the file's absolute path. Keep `work_dir`.
2. Call `draft_start` with `work_dir` and `language` (`ko` or `en`, usually the user's language).
   Its `instructions` are the drafting guide; follow them unless the user asks for something else.
3. Call `draft_outline` with `after: null` (follow `nextCursor` if present).
4. Read with `draft_read_group`: `after: null`, then each `nextCursor` exactly as given. Reading
   the whole paper usually gives the best draft; `draft_reading_status` shows what is unread.
5. Call `draft_submit` with the whole draft. Use only `selectionIds` that `draft_read_group`
   issued in this draft. Steps, connections and supporting material have capacities (16/32/32).
6. If a call is rejected, its `error` says what to fix; fix it and call again. Nothing ends the
   draft. Submitting again replaces the saved files.
7. If the source cannot support a usable draft, `draft_finish_incomplete` records why.

Reading a long paper takes many calls. In Claude Code a subagent given the path, the language and
this skill keeps that reading out of the main conversation.

## Outputs

`draft_submit` returns `outputs`:

- `draft.html`: a reader page with the problem, limits, a diagram linked to numbered steps, joint
  connections, conditions, attached material and the exact source passages. It notes when the
  draft was made from partial reading. Offer to open it (`open` on macOS, `xdg-open` on Linux).
- `draft.mmd`: a Mermaid flowchart of the same steps and connections.
- `backbone.txt` (plain text) and `backbone.json` (the full record).

Drafts live in `<work_dir>/argument/draft-N/`; a new `draft_start` makes another.

The source text goes to the model running this agent.

Tool names here are the articlereviewer MCP server's. Some agents show them with a prefix, such as
`mcp__articlereviewer__open_source`.

# Design

## Layers

- **Kernels (`src/core/`)**: pure functions `(document, state, …) → state`. Each module has a
  contract (system text, tool schemas, a packaged skill under `src/core/resources/skills/`) and a
  tool function returning `{state, result, done}`. Kernels call no model.
  - Argument draft: `argument-backbone.ts` and `source-reading.ts`.
  - Section and methodology review: `passage-review.ts`, `methodology-profiles.ts`, the context
    modules and `passage-publication.ts`.
  - References: `references.ts`, `citation-checks.ts` and `reference-review.ts`.
  - Citation content: `reference-agent.ts`, `scholarly.ts`, `reference-*` and `citation-*`.
    Retraction, concern and correction notices come from the records already received
    (`update-notices.ts`).
  - Numbers: `numbers.ts` recomputes printed statistics (its own distribution functions, checked
    against R) and the checks the agent requests on values it must show are printed, including a
    2×2 table's odds ratio and χ² and the power of a two-proportion sample size.
  - Reporting checklists: `checklists.ts` holds six guidelines with their official numbering (read
    from the official files) and the tool's own short item wording; an item found is bound to
    selectors the source-reading tools issued.
- **Readers**: `findings.ts`, `parsers.ts` and `pdf*.ts` (PDF, DOCX, XLSX, Markdown, text), plus
  `src/document-plugins/` (DOC, HWP, HWPX). For a PDF, `pdf-pages.ts` finds running heads,
  footers and page numbers by repetition, notes in small type at the foot of pages, and raised
  note numbers in the text (written `[^n]`, as DOCX notes are).
- **Structure (`document-structure.ts`)**: one pass places headings, the abstract, the body,
  notes, the bibliography and page furniture, from the format's own marks, PDF typography, the
  text's form (capitals, numbering) and content (a run of entries dense in years and publication
  details). Labels such as "Abstract" and "References" are one signal, not the only one. Every
  kernel reads it through `structureOf(document)`; the host attaches it with the agent's
  corrections (`source_structure`, kept in the work folder's `structure.json`).
- **Plugin host (`src/plugin/`)**: one MCP server.
  - `workspace.ts` opens sources, owns the work folder and the structure corrections, and serves
    plain reading and search over the source (`source_read`, `source_search`); `server.ts` routes
    tools and runs one folder's calls in order; `network.ts` restricts fetches to the fixed
    scholarly hosts, one request at a time per host, with one retry after a 429.
  - A correction that changes a review's units or a bibliography keeps the earlier review or check
    beside a new one (`<folder>-previous-N`); nothing is rewritten under it.
  - One module per review: `argument.ts`, `passages.ts`, `references.ts`, `citations.ts`,
    `numbers.ts`, `checklists.ts`. Each stores kernel state in the work folder and writes readable
    views.
  - Presentation (`present.ts` and `*-summary.ts`): every module's closing tool returns `summary`,
    one line per item, and writes a report file in the review's language with the details. Long
    text stays in the file; the summary never expands it. The language is English unless the user
    writes in Korean or asks for Korean.
  - The `show` line and the skills ask the agent to start its reply with the summary as returned,
    its own explanation after. `open_source`'s structure summary is for when the user asks; when
    the structure rests on inference or corrections, every module summary carries a "Structure to
    check" line instead (`withStructure` in `structure-summary.ts`), because in agent runs module
    summaries reached the user and structure summaries mostly did not.
  - The host never re-implements a kernel rule.

## Validity, not process

Kept, because they make an output true to its source:

- selectors issued for passages actually read, with exact quotations filled in by the kernel;
- tool-input schemas;
- ID, link and graph structure;
- source-hash change detection;
- labels that say what something is ("partial reading", "possible recurrence", "rests on a
  model-resolved meaning").

Removed, because they policed how the tools are used:

- request and token budgets, correction allowances, reserved or funded requests;
- one-shot submission, read-everything gates and single-pass or no-retry rules;
- per-URL approval, the lookup cap and budget pauses;
- held questions and reviewer adoption.

Do not add them back.

The contracts whose behaviour changed carry new versions: `argument-draft-3` (one-line
propositions, titled material, no rule that every step reach the main claim), `passage-review-4`
(one-line candidate titles; units over the document structure, notes as units of their own),
`source-reading-groups-2` (groups over the document structure, notes last, furniture never read)
and `scholarly-derived-coverage-4`. Contracts new to this repository: `document-structure-1`,
`numbers-check-1` and `reporting-checklist-1`.

## Tests and the recorded Python answers

The kernels were ported from a Python core that no longer exists. Many tests compare with its
recorded answers (`test/oracle/*.json.gz`, through `src/core/oracle.ts`):

- **Deliberate differences** are listed in `MIGRATIONS` in `oracle.ts` and applied to the recorded
  answers before comparing: renames, removed fields, reworded errors. Add an entry when a kernel
  changes on purpose; nothing else may differ.
- **Trajectories that thread state** (passage review, the citation agent) cannot be migrated: a
  changed state shape changes every later case's key. They run locally, and their rejections and
  assertions are checked call by call.
- **New cases cannot be recorded.** Write explicit assertions instead.

Plugin tests (`src/plugin/*.test.ts`) drive the server with synthetic sources, including DOC, HWP
and HWPX fixtures, and stubbed scholarly replies. No test reaches the network.

## Distribution

One npm package, `article-review`, carries everything needed at run time:

- the bundled command `server/article-review.mjs`;
- pdf.js data;
- the skill texts;
- third-party licences.

It has no dependencies. It is built in CI and never committed. Each agent reaches it this way:

- **Claude Code and Codex** install `plugins/article-review/` from the repository's marketplaces
  (`.claude-plugin/marketplace.json`, `.agents/plugins/marketplace.json`). The plugin launches
  `npx -y article-review@<pinned version> mcp`.
- **pi, Hermes and DeepSeek Harness** get the same command written into their own config by
  `article-review connect`, and the skills copied as `article-review-*` folders carrying a
  marker file.
- **Any other MCP client** runs the same command.

The pinned version means an installed plugin never changes code underneath the user. Updating is a
new release.

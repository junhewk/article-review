# Changelog

## 0.1.1 (unreleased)

- Releases are published through npm trusted publishing (OIDC) with provenance; no npm token is
  stored in the repository.
- `version:set` also updates the server command pinned in the README.

## 0.1.0 (2026-12-02)

The first release. The review kernels of ReviewTab (a desktop reviewer-support app, discontinued
at 0.1.3) as an agent plugin: one local MCP server and skills for Claude Code, Codex, pi, Hermes,
DeepSeek Harness and any MCP client. MIT licensed.

### Modules

- **Argument draft:** a premise-conclusion reconstruction of the main argument, one line per
  proposition, with thought experiments and analogies named beside their steps and objections
  and replies in `draft.md`.
- **Section review:** questions about local inconsistency, shifts of concept or scope, unlicensed
  inference and consequential ambiguity, unit by unit, in any order.
- **Methodology review:** a source-bound reconstruction of each unit's methods, then concerns under
  one of five study profiles (quantitative, qualitative, systematic, scoping, narrative review).
- **Reference check:** bibliography format and consistency, and records at Crossref or OpenAlex,
  with retractions, expressions of concern and corrections (including the Retraction Watch
  Database).
- **Citation check (experimental):** each citing claim compared with the cited work's passages,
  found at fixed scholarly APIs.
- **Numbers check:** p values recomputed from test statistics, percentages from counts and ratio
  estimates against their intervals, with GRIM, GRIMMER, sums, 2×2 tables and two-proportion power
  on values the agent shows are printed.
- **Reporting checklists:** CONSORT 2025, PRISMA 2020, STROBE, PRISMA-ScR, COREQ and SRQR, with
  ethics, consent, conflicts, funding, data and registration declarations.

### Reading sources

- PDF, DOCX, XLSX, Markdown, text, DOC, HWP and HWPX.
- One structure pass for every module: headings from styles, PDF typography or the text's form;
  an abstract that ends at the next heading; a bibliography found by its label or its entries'
  form; footnotes and endnotes, and in PDFs, notes at the foot of pages with their raised numbers
  linked; running heads, footers and page numbers left out. The agent can correct it with
  `source_structure`.

### Behaviour

- Each module returns a one-line-per-item summary for the agent to show first, and writes the
  details to a report beside the source. English by default; Korean when the user writes in
  Korean or asks for it.
- No budgets, approvals, one-shot submissions or correction limits. The server checks only that
  results hold to the source: quotations from issued selectors, schemas, structure and an
  unchanged file.
- The server calls no model. Network use is limited to fixed scholarly APIs, one request at a time
  per host, with one retry after a rate-limit reply.

See the README's "Known limits" for what this release does not do.

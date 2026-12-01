# articlereviewer

An agent plugin for reading a scholarly article against its own text. It gives your agent
(Claude Code, Codex, or any MCP client) bounded, source-linked tools over a local file. Every
quotation it saves comes from passages the tools actually delivered; the server fills in the exact
source text.

| Module | Skill | What it produces |
| --- | --- | --- |
| Argument draft | `argument-draft` | A draft of the main argument: propositions, joint connections, conditions, attached examples and objections. Includes an HTML reader with a diagram, Mermaid and JSON. |
| Section review | `section-review` | Unit-by-unit questions about local inconsistency, shifts of concept or scope, unlicensed inference and consequential ambiguity. |
| Methodology review | `methodology-review` | A source-bound reconstruction of each unit's methods, then concerns under one study profile (quantitative, qualitative, systematic, scoping, narrative). |
| Reference check | `reference-check` | Bibliography format and consistency, plus Crossref/OpenAlex record lookups. |
| Citation check (experimental) | `citation-check` | Whether each citing claim matches the cited work's passages, after finding its sources at fixed scholarly APIs. |

Sources: PDF, DOCX, XLSX, Markdown, text, DOC, HWP and HWPX.

## Install

Needs Node 22.

```sh
corepack pnpm install
corepack pnpm build          # writes server/: the bundled MCP server, pdf.js data, skill texts, licences
claude --plugin-dir .        # Claude Code; Codex reads .codex-plugin/
```

Then ask, for example: "Draft the main argument of /abs/path/paper.pdf as a diagram", "Review the
methods of this paper as a quantitative study", or "Check the references in this manuscript."

## How it works

`open_source` parses the file and creates one work folder beside it, `<file>.articlereviewer/`.
Every module writes there:

```text
paper.pdf.articlereviewer/
  source.json                  path, hash, format
  argument/draft-N/            draft.html, draft.mmd, backbone.txt, backbone.json, session.json
  section/                     report.md, state.json
  methodology/<profile>/       report.md, state.json
  references/                  report.md, report.json, state.json
  citations/                   report.md, state.json, tasks/, responses/
```

Each module hands the agent a contract: system text, tool schemas and a packaged skill. The agent
reads through the tools and saves its results through them. The server checks the results are well
formed and writes the views:

- schemas;
- quotations only from issued selectors, with exact source ranges;
- IDs, links and graph structure;
- an unchanged source file, detected by hash.

Usage is not limited: no budgets, approvals, one-shot submissions or correction limits. A rejected
call explains what to fix and nothing ends. Drafts can be resubmitted, units reopened and lookups
repeated.

## Privacy and network

The server calls no model. The source text goes to whatever model runs your agent; choose that
model accordingly. The only network use is the reference and citation checks, which go over HTTPS
to these fixed hosts:

- Crossref, OpenAlex, DataCite and Unpaywall;
- NCBI E-utilities (PubMed, PMC) and Europe PMC;
- arXiv and bioRxiv.

Their URLs are built from the saved bibliography or a bound identifier. Any other host is refused,
so a URL suggested by a model or a source is never fetched. Open-access locations are listed but
not downloaded; a user can attach a PDF they obtained themselves.

## What the results are

Drafts and proposals for the person using them. A saved argument draft is unreviewed. A question is
a proposal with the model's own labels, and a "matching record" is not proof of a source's content.
Missing text is never a contradiction. Nothing here certifies an article's logic or science or
replaces the reader's judgment.

## Development

```sh
corepack pnpm typecheck
corepack pnpm test           # kernel and plugin tests
corepack pnpm build
claude plugin validate .
```

`src/core/` holds the review kernels, `src/plugin/` the MCP host, and `skills/` the agent skills.
See [docs/design.md](docs/design.md) for where rules live and how the tests relate to the original
Python core.

## Origin and licence

The kernels come from ReviewTab, a desktop reviewer-support app discontinued at 0.1.3. This
repository drops the app's UI, locked model host, budgets and approvals. MIT licensed; see
`LICENSE`. The built server bundles the third-party packages listed in
`server/THIRD_PARTY_LICENSES.md` (pdf.js and cfb are Apache-2.0; the rest are MIT).

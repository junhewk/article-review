# articlereviewer

An agent plugin for reading a scholarly article against its own text. It gives your agent
(Claude Code, Codex, or any MCP client) bounded, source-linked tools over a local file. Every
quotation it saves comes from passages the tools actually delivered; the server fills in the exact
source text.

| Module | Skill | What it produces |
| --- | --- | --- |
| Argument draft | `argument-draft` | A draft of the main argument: propositions, joint connections, conditions, attached examples and objections. Shows a one-line-per-proposition summary in the conversation; the full draft goes to `draft.md` and JSON. |
| Section review | `section-review` | Unit-by-unit questions about local inconsistency, shifts of concept or scope, unlicensed inference and consequential ambiguity. |
| Methodology review | `methodology-review` | A source-bound reconstruction of each unit's methods, then concerns under one study profile (quantitative, qualitative, systematic, scoping, narrative). |
| Reference check | `reference-check` | Bibliography format and consistency, plus Crossref/OpenAlex record lookups. |
| Citation check (experimental) | `citation-check` | Whether each citing claim matches the cited work's passages, after finding its sources at fixed scholarly APIs. |

Sources: PDF, DOCX, XLSX, Markdown, text, DOC, HWP and HWPX.

## Install

Needs Node 22 or later (the server runs with `npx`). Nothing to build.

| Agent | Install |
| --- | --- |
| Claude Code | `/plugin marketplace add junhewk/articlereviewer`, then `/plugin install articlereviewer@articlereviewer` |
| Codex | `codex plugin marketplace add junhewk/articlereviewer`, then `codex plugin add articlereviewer@articlereviewer` |
| pi | `npx -y articlereviewer connect pi` |
| Hermes | `npx -y articlereviewer connect hermes` |
| DeepSeek Harness | `npx -y articlereviewer connect dsh` |
| Any other MCP client | server command `npx -y articlereviewer@0.1.0 mcp`; skills in `plugins/articlereviewer/skills/` |

The `connect` command is for agents that do not read Claude Code or Codex plugins.

- **What it changes:** it adds the MCP server to the agent's own config (`~/.pi/agent/mcp.json`,
  `~/.hermes/config.yaml`, `~/.dsh/cordis.patch.yml`) and copies the skills as
  `articlereviewer-*`. Only articlereviewer's own entries are touched; comments and other servers
  are kept.
- **Backups:** the previous config is saved under `~/.articlereviewer/backups/`.
- **Previewing and undoing:** `--dry-run` shows the changes without making them, and
  `npx -y articlereviewer remove <agent>` undoes them.

Then ask, for example: "Draft the main argument of /abs/path/paper.pdf as a diagram", "Review the
methods of this paper as a quantitative study", or "Check the references in this manuscript."

## How it works

`open_source` parses the file and creates one work folder beside it, `<file>.articlereviewer/`.
Every module writes there:

```text
paper.pdf.articlereviewer/
  source.json                  path, hash, format
  argument/draft-N/            draft.md, backbone.json, session.json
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
corepack pnpm install
corepack pnpm typecheck
corepack pnpm test           # kernel, plugin, connect and release-consistency tests
corepack pnpm build          # server/: the articlereviewer command, pdf.js data, skill texts, licences
node server/articlereviewer.mjs connect hermes --local   # register this checkout's build with an agent
```

`src/core/` holds the review kernels and `src/plugin/` the MCP host and the `articlereviewer`
command. `plugins/articlereviewer/` is the Claude Code and Codex plugin, and its `skills/` are the
skills every agent receives. See [docs/design.md](docs/design.md) for where rules live and how the
tests relate to the original Python core.

**Releasing:**

1. `corepack pnpm version:set X.Y.Z` updates package.json and every pinned `articlereviewer@X.Y.Z`.
2. Commit, then tag and push `vX.Y.Z`.
3. The release workflow tests the build, publishes to npm with provenance (the `NPM_TOKEN`
   secret) and creates the GitHub release.

## Origin and licence

The kernels come from ReviewTab, a desktop reviewer-support app discontinued at 0.1.3. This
repository drops the app's UI, locked model host, budgets and approvals. MIT licensed; see
`LICENSE`. The built server bundles the third-party packages listed in
`server/THIRD_PARTY_LICENSES.md` (pdf.js and cfb are Apache-2.0, yaml is ISC, the rest are MIT).

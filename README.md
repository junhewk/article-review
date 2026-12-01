# articlereviewer

An agent plugin for reading a scholarly article against its own text. It gives your agent
(Claude Code, Codex, or any MCP client) bounded, source-linked tools over a local file. Every
quotation it saves comes from passages the tools actually delivered.

- **Argument draft**: a draft of the main argument (propositions, joint connections, conditions,
  attached examples and objections) with a static HTML reader, a diagram and a Mermaid export.
- **Section and methodology review** and **reference checks**: being moved in from ReviewTab.

Sources: PDF, DOCX, XLSX, Markdown, text, DOC, HWP and HWPX.

## Install

```sh
corepack pnpm install
corepack pnpm build          # writes server/ (the bundled MCP server and its data files)
claude --plugin-dir .        # Claude Code; Codex reads .codex-plugin/
```

Then ask, for example: "Draft the main argument of /abs/path/paper.pdf as a diagram."

## What it does and does not do

The server opens files, hands out source passages, checks that results are well formed (schemas,
issued selectors with exact quotations, links, an unchanged source file) and writes readable views.
It calls no model. How you use it is up to you: there are no budgets, approvals or one-shot limits.
The source text goes to whatever model runs your agent.

Results are drafts and proposals. Nothing here certifies an article's logic or science.

## Origin and licence

The review kernels come from ReviewTab (discontinued at 0.1.3). MIT licensed; see `LICENSE`.
The built server bundles third-party packages listed in `server/THIRD_PARTY_LICENSES.md`.

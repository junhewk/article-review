# article-review

An agent plugin (skills + one local MCP server) for reading scholarly articles against their
source: an argument draft, section review, methodology review, reference checks, a citation
check, a numbers check and reporting-guideline checklists. The user's own agent runs the model; this repository supplies the tools, the review kernels
and the document readers. Start with [README.md](README.md) and [docs/design.md](docs/design.md).

The kernels began as ReviewTab's core (closed-review-pi, discontinued at 0.1.3). This repository
does not import from, point at, or change that repository or `../hermes-review`.

## Where things live

- `src/core/`: review kernels and readers. Rules live here; the plugin host calls them and never
  re-implements one.
- `src/document-plugins/`: the DOC, HWP and HWPX readers.
- `src/plugin/`: the MCP server, one module per review, and the `article-review` command
  (`mcp`, `connect`, `remove`).
- `plugins/article-review/`: the Claude Code and Codex plugin (it launches
  `npx -y article-review@<version> mcp`); its `skills/` go to every agent.
  `src/core/resources/skills/` holds the skills packaged into contracts.
- `server/`: build output of `corepack pnpm build`, published in the npm package; git-ignored.
- One version is pinned in package.json, both plugin manifests and the npx args. Change it only
  with `corepack pnpm version:set X.Y.Z`; `src/plugin/release.test.ts` checks they agree.

## What the code does and does not do

- The plugin does not police how it is used. There are no budgets, approvals, gateway rules,
  locked hosts, correction limits, reading gates, single passes or one-shot submissions. Do not
  add them.
- It keeps output validity:
  - quotations come only from selectors issued for passages actually read, and the kernel fills in
    the exact source text;
  - tool inputs follow their schemas;
  - IDs, links and structure are checked;
  - a changed source file is detected.
- The server calls no model. Network access is limited to the fixed scholarly API hosts in
  `src/plugin/network.ts`; it never fetches a URL a model or a source chose.
- Do not claim certified logic, verified science or a correct review. Results are drafts and
  proposals, with labels that say what they are.

## Tests

- Comparisons with the recorded Python answers stay meaningful only for unchanged behaviour. When
  a kernel changes on purpose, add a `MIGRATIONS` entry in `src/core/oracle.ts`, or replace the
  comparison with explicit assertions. Never edit a recording.
- No test reaches the network: stub `setLookupFetch` and `setScholarlyFetch`.

## Evaluating in an agent

- Test a change the way a user meets it: in the agent's own interactive UI (a TUI such as dsh-tui,
  or Claude Code), in a terminal the owner can watch, not through a headless or one-shot mode.
  [docs/evaluation.md](docs/evaluation.md) has the procedure and the expected results.
- Use synthetic or public sources. A synthetic manuscript with planted errors shows whether each
  module finds what it should.
- Judge what reached the user: a summary counts as shown only if it is in the agent's reply.
  Check claims against the agent's own session record (its export), not a screen scrape.
- The plugin's domain is what the tools return and what the skills say. A model's wrong call
  arguments or its own commentary after the summary are the agent's.

## Privacy while developing

- Real manuscripts are confidential. Nothing from a real manuscript goes into commits, test
  fixtures, issues or anything that leaves the machine. Fixtures are synthetic or public.
- Evaluation sets and their answer keys stay out of this repository.
- Ask before any run against a real model or a live external API.
- The build refuses to bundle private-network addresses, home paths or the patterns in the
  untracked `.private-patterns` file.

## Working

- Use `set -o pipefail` in pipelines. Stop processes by PID only, never a broad `pkill -f`.
- Git: commit when a step is done; pushing, publishing and tagging are the owner's.
- `connect` edits other agents' config files: keep it to our own entries, back up first, and test
  it with temporary homes (HOME, PI_CODING_AGENT_DIR, HERMES_HOME, DSH_HOME), never the real ones.
- Checks: `corepack pnpm typecheck`; `corepack pnpm test`; `corepack pnpm build`;
  `claude plugin validate plugins/article-review`. After changing a tool, run
  `corepack pnpm docs:tools`; after a user-visible change, add a line to CHANGELOG.md.

# articlereviewer

An agent plugin (skills + one local MCP server) for reading scholarly articles against their
source: a source-linked argument draft, section review, methodology review and reference checks.
The user's own agent (Claude Code, Codex, pi, hermes or an orchestrator) runs the model; this
repository supplies the tools, the review kernels and the document readers.

The kernels began as ReviewTab's core (closed-review-pi, discontinued at 0.1.3). This repository
does not import from, point at, or change that repository or `../hermes-review`.

## What the code does and does not do

- The plugin does not police how it is used. There are no budgets, approvals, gateway rules,
  locked hosts, correction limits, reading gates or one-shot submissions. Do not add them.
- It keeps output validity: quotations come only from selectors the tools issued for passages
  actually read, and the core fills in the exact source text; tool inputs follow their schemas;
  IDs, links and structure are checked; a changed source file is detected.
- The server calls no model. Network access is limited to the fixed scholarly APIs the reference
  checks use; it never fetches a URL a model chose.
- Do not claim certified logic, verified science or a correct review. Results are drafts and
  proposals for the person using the agent.

## Privacy while developing

- Real manuscripts are confidential. Nothing from a real manuscript goes into commits, test
  fixtures, issues or anything that leaves the machine. Fixtures are synthetic or public.
- Evaluation sets and their answer keys stay out of this repository.
- Ask before any run against a real model or a live external API.

## Working

- Use `set -o pipefail` in pipelines. Stop processes by PID only, never a broad `pkill -f`.
- Git: commit when a step is done; pushing, publishing and tagging are the owner's.
- Checks: `corepack pnpm typecheck`; `corepack pnpm test`; `corepack pnpm build`.

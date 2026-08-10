# Upstream prior art on multi-backend support

Type: research
Status: resolved

## Question

Does upstream `frapsMatheus/CodingWorkflow` already have issues, PRs, branches, or forks discussing Claude support or a provider abstraction? CONTRIBUTING.md requires searching existing issues/PRs before duplicate work. Capture: any existing discussion, the maintainer's stated position if any, and any fork that already attempted this.

## Answer

Nothing exists upstream. `gh issue list`/`gh pr list --state all` return zero issues and zero PRs; the repo has zero forks, one branch (`main`), one commit (`2d46cb0 Initial open source release`, pushed 2026-08-08), and discussions disabled — all confirmed via `gh api repos/frapsMatheus/CodingWorkflow` (2026-08-09).
The maintainer has stated no position on other providers; README and CONTRIBUTING document the project as Codex-only, and "claude"/"anthropic" appear nowhere in the codebase.
Any Claude-backend or provider-abstraction proposal would be the first upstream.
Full findings with citations: [.scratch/claude-backend/research/upstream-prior-art.md](../research/upstream-prior-art.md)

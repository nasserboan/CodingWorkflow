# Upstream prior art: Claude / multi-provider support in frapsMatheus/CodingWorkflow

Date: 2026-08-09. All GitHub data fetched via `gh` CLI against `frapsMatheus/CodingWorkflow`.

## Conclusion

**Nothing exists.** No issues, PRs, branches, forks, or discussions mention Claude support, other-provider support, or a provider abstraction — because there are zero issues, zero PRs, zero forks, one branch, and discussions are disabled. The repo was open-sourced one day ago with a single commit and is documented as Codex-only. No maintainer position on other providers is stated anywhere.

## Evidence

### Repo is one day old, single commit
- `gh api repos/frapsMatheus/CodingWorkflow` → `created_at: 2026-08-08T19:42:24Z`, `pushed_at: 2026-08-08T19:52:01Z`, `forks_count: 0`, `open_issues_count: 0`, `default_branch: main`, `has_discussions: false`, `has_issues: true`.
- `gh api repos/frapsMatheus/CodingWorkflow/commits?per_page=100` → exactly one commit: `2d46cb0 Initial open source release`.

### No issues or PRs (open or closed)
- `gh issue list -R frapsMatheus/CodingWorkflow --state all --limit 100` → empty.
- `gh pr list -R frapsMatheus/CodingWorkflow --state all --limit 100` → empty.
- `gh search issues "repo:frapsMatheus/CodingWorkflow"` and `gh search prs "repo:frapsMatheus/CodingWorkflow"` → both empty.

### No branches beyond main, no forks
- `gh api repos/frapsMatheus/CodingWorkflow/branches` → only `main`.
- `gh api repos/frapsMatheus/CodingWorkflow/forks --paginate` → empty. So no fork has attempted Claude support.

### No Claude/Anthropic mention in the codebase; project is Codex-only by design
- `gh search code "claude repo:frapsMatheus/CodingWorkflow"` → no results (caveat: GitHub code-search indexing can lag for a day-old repo, so this was cross-checked locally).
- Local grep of the clone (`grep -ril claude|anthropic|provider|openai|gemini`) finds "provider"/"openai" only in generated Codex App Server bindings (`packages/contracts/src/generated/**`, e.g. `ModelProviderCapabilitiesReadResponse.ts`) and in README links to Codex. Zero occurrences of "claude" or "anthropic" anywhere outside `.scratch/`.
- `/Users/nasserboan/projects/other/CodingWorkflow/README.md:7` — "Coding Workflows is a local-first visual orchestrator for [Codex](https://openai.com/codex/) skills."; line 29 requires an authenticated `codex` CLI with `codex app-server`.
- `/Users/nasserboan/projects/other/CodingWorkflow/CONTRIBUTING.md:31` — the only provider-adjacent guidance: "Do not edit generated Codex bindings by hand. Run `npm run generate:codex` when the supported protocol changes." No stance on other providers.

### No external discussion
- WebSearch for `frapsMatheus CodingWorkflow claude OR provider OR anthropic` (2026-08-09) → no results referencing this repo; only generic Claude Code pages (e.g. https://github.com/anthropics/claude-code, https://claude.com/product/claude-code).

## Implication

CONTRIBUTING.md's "search existing issues/PRs first" requirement is satisfied trivially: there is nothing to duplicate. Any Claude-backend or provider-abstraction proposal would be the first of its kind upstream.

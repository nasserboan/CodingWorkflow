# Contributing to Coding Workflows

Thank you for helping improve Coding Workflows.

## Before you start

- Search existing issues and pull requests before starting duplicate work.
- Open an issue before a large change, breaking change, new dependency, or architectural change.
- Keep each pull request focused on one problem.
- Never commit credentials, `.env` files, local databases, retained worktrees, generated build output, or dependency directories.

Small bug fixes, documentation changes, and focused test improvements do not need a prior issue.

## Development setup

```bash
git clone https://github.com/frapsMatheus/CodingWorkflow.git
cd CodingWorkflow
npm install
npm run dev
```

Create a branch from `main` with a short descriptive name, such as `fix/manual-prompt-focus` or `feature/model-selector`.

## Code changes

- Follow the patterns and style already present in the affected workspace.
- Prefer a small direct change over a new abstraction or dependency.
- Preserve local-first behavior and the existing security boundaries.
- Add or update the smallest test that proves non-trivial behavior.
- Do not edit generated Codex bindings by hand. Run `npm run generate:codex` when the supported protocol changes.
- Update user-facing documentation when behavior, setup, configuration, or storage changes.

## Required checks

Run these commands before opening a pull request:

```bash
npm run typecheck
npm test
npm run build
```

## Pull request rules

A pull request must:

1. Have a clear, specific title written as an action.
2. Explain the problem and why the change is needed.
3. Summarize the implementation without repeating the diff.
4. Link its issue with `Closes #123` when an issue exists.
5. Include tests or explain why no test is useful.
6. Include screenshots or a short recording for visible UI changes.
7. List the commands used to verify the change.
8. Call out migrations, compatibility concerns, security effects, and follow-up work.
9. Keep unrelated formatting, refactors, and dependency updates out of the change.
10. Pass all automated checks and resolve review conversations before merge.

Draft pull requests are welcome for early feedback. Mark the pull request ready only when it satisfies the checklist in the pull request template.

## Review expectations

- Be direct, respectful, and specific.
- Discuss the code and its effects, not the contributor.
- Respond to requested changes or explain the tradeoff.
- Let maintainers resolve conversations after they verify the response.
- Avoid force-pushing after review starts unless rewriting history is necessary and clearly announced.

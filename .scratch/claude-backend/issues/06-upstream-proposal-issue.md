# Draft and open the upstream proposal issue

Type: task
Status: resolved
Assignee: nasserboan (claimed 2026-08-09)
Blocked by: 01, 05

## Question

Write the proposal issue for `frapsMatheus/CodingWorkflow` per CONTRIBUTING.md ("open an issue before an architectural change"): problem (vendor lock on Codex), proposed design (global backend setting + provider seam, from the abstraction ticket), gaps and emulations on the Claude side, what stays untouched on the Codex path. Human reviews the draft, then it's posted (needs the user's GitHub account — HITL). Resolving this ticket reaches the destination.

The draft must also settle the one compatibility question graduated from the map's fog (CONTRIBUTING PR rule 8 — call out compatibility): what the proposal says happens to saved workflows whose nodes reference the other backend's skill paths and model ids when `CODING_WORKFLOWS_BACKEND` flips — e.g. workflows are effectively backend-bound and fail run-start skill validation with a clear error, rather than migrating.

## Assets

- [Proposal draft](../proposal-draft.md) — reviewed and approved by the user (2026-08-09).

## Answer

Resolved 2026-08-09. The proposal was drafted from the five closed decisions, reviewed by the user, and posted upstream as [Proposal: support Claude Code as a second agent backend behind a global setting (frapsMatheus/CodingWorkflow#1)](https://github.com/frapsMatheus/CodingWorkflow/issues/1) — the first issue on the repo.

The compatibility question graduated from the fog is settled in the proposal as: **workflows are backend-bound** — flipping `CODING_WORKFLOWS_BACKEND` makes a workflow built against the other backend fail at run start via the existing `validateSkills` path (`apps/server/src/scheduler.ts:219-224`, keyed on `skill.path`, error "Skill is no longer available"); no migration of saved workflows, no storage changes.

This resolution reaches the map's destination. Next effort (out of scope here): after maintainer feedback, `/to-spec` then `/to-tickets` for the implementation.

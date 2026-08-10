# Spec: Claude Code as a second agent backend behind a global setting

Label: ready-for-agent
Source: [wayfinder map](map.md) · [upstream proposal issue #1](https://github.com/frapsMatheus/CodingWorkflow/issues/1)
Published: [frapsMatheus/CodingWorkflow#2](https://github.com/frapsMatheus/CodingWorkflow/issues/2) (2026-08-09)
Tickets (2026-08-09, blocking edges in each body — no triage access for native links): [#3 seam prefactor](https://github.com/frapsMatheus/CodingWorkflow/issues/3) → [#4 setting + skills/models](https://github.com/frapsMatheus/CodingWorkflow/issues/4) → [#5 end-to-end handover](https://github.com/frapsMatheus/CodingWorkflow/issues/5) → parallel: [#6 attention](https://github.com/frapsMatheus/CodingWorkflow/issues/6), [#7 interrupt/steer](https://github.com/frapsMatheus/CodingWorkflow/issues/7), [#8 docs/compat](https://github.com/frapsMatheus/CodingWorkflow/issues/8)

## Problem Statement

Coding Workflows only runs workflows through Codex. A user whose agent of choice is Claude Code — already installed and authenticated on their machine through their subscription — cannot use the app at all. There is no way to point a workflow at Claude, and the server's internals speak the Codex protocol directly, so today there is no place where a second agent could plug in.

## Solution

The app gains a global backend setting: Codex (the default, unchanged) or Claude Code. When Claude is selected, workflows run exactly as they do today — same canvas, same skills-based nodes, same structured handover between steps, same approval and attention flow in the browser — but each step is executed by the user's installed `claude`, billed to their existing subscription, never to API credits. The whole app stays backend-agnostic above a single provider seam; a workflow never mixes backends.

## User Stories

1. As a Claude Code user, I want to select Claude as the app's backend via an environment variable, so that my workflows run on the agent I already pay for and trust.
2. As an existing Codex user, I want the app to behave byte-for-byte the same when I don't set the backend variable, so that this feature costs me nothing.
3. As a Claude Code user, I want the app to drive the `claude` binary already installed and logged in on my machine, so that I never manage a second installation or authentication.
4. As a subscription user, I want the app to guarantee my runs are billed to my subscription login and never silently to an inherited API key, so that I don't get surprise API charges.
5. As a user with a non-standard install, I want to override the path to the `claude` binary, so that the app finds it even when it's not on my PATH.
6. As a user without Claude installed, I want run start to fail immediately with a clear error when the backend is Claude and the binary is missing, so that I don't debug a hung run.
7. As a workflow author, I want the skill picker to list my Claude skills (user-level and project-level) with names and descriptions, so that I build Claude workflows the same way I build Codex ones.
8. As a workflow author, I want the model selector to list Claude models with their supported effort levels, so that I tune each step the way I tune reasoning effort on Codex.
9. As a workflow author, I want each step to invoke its chosen skill on Claude, so that node semantics are the same on both backends.
10. As a workflow runner, I want each completed step to hand over structured JSON to the next step, so that inter-step handover works identically on Claude.
11. As a workflow runner, I want a step whose structured handover repeatedly fails validation to be marked failed like any other turn failure, so that failures are visible and consistent.
12. As a workflow runner, I want command approvals, file/patch approvals, permission escalations, user-input questions, and elicitations from Claude to appear in the browser exactly like Codex ones, so that I answer them without caring which backend asked.
13. As a workflow runner, I want approval requests to stay pending while I decide in the browser, so that the agent waits for me rather than timing out.
14. As a workflow runner, I want to see Claude's agent messages, commands, and command output stream into the activity feed, so that I can follow a run live.
15. As a workflow runner, I want to interrupt a running Claude step, so that I keep the same control I have over Codex runs.
16. As a workflow runner, I want to steer a running Claude step with extra text, so that I can correct course mid-turn (accepting it's best-effort delivery).
17. As a workflow runner, I want parallel-ready steps to run concurrently on Claude like they do on Codex, so that graph semantics don't change per backend.
18. As a workflow runner, I want to restart a failed run from a step on Claude, so that recovery works the same on both backends.
19. As a user of the web UI, I want the interface to know which backend is active, so that labels like "fresh Codex thread" don't lie to me.
20. As a user who flips the backend setting, I want a workflow built against the other backend's skills to fail at run start with a clear "skill no longer available" error, so that I learn immediately that workflows are backend-bound instead of getting a broken mid-run state.
21. As a user, I want my saved workflows, projects, runs, and git history untouched by the backend setting, so that switching (or switching back) never corrupts data.
22. As an upstream maintainer, I want the Codex path preserved with no behavior change and no schema change, so that reviewing this contribution is cheap and safe.
23. As an upstream maintainer, I want the backend seam to be one small interface rather than per-backend branches in the scheduler, so that a future backend doesn't fork the codebase again.
24. As a contributor, I want the Codex-specific protocol translation to live in the Codex adapter, so that reading the scheduler no longer requires knowing Codex's JSON-RPC methods.
25. As a README reader, I want the requirements section to state the Claude alternative, so that setup instructions match reality.

## Implementation Decisions

All decisions were locked in the wayfinder effort (see Source links); the upstream proposal issue is the maintainer-facing summary of the same design.

- **Provider seam**: an `AgentClient` interface consumed by the scheduler and the HTTP layer, with two implementations (Codex adapter wrapping the existing client, Claude adapter). Surface: lifecycle (`start`/`stop`), `listSkills`, `listModels`, `startThread`, `startTurn` (skill, prompt, model, effort), `waitForTurn` (status + structured output), `interrupt`, `steer`, and normalized events (`activity`, `attention` with respond/reject, `skillsChanged`, `stderr`, `exit`). Adapters emit already-normalized events; the Codex JSON-RPC → attention-kind translation moves out of the scheduler into the Codex adapter as pure code motion. Rejected: per-backend branching inside the scheduler (every future event kind would fork).
- **Global setting**: `CODING_WORKFLOWS_BACKEND=codex|claude`, read by the server config module, default `codex`. Follows the existing env-var configuration pattern; no settings UI or persistence. The browser learns the active backend from the session bootstrap response (extended with a `backend` field).
- **Claude mechanism**: the `@anthropic-ai/claude-agent-sdk` (new server dependency) in streaming-input mode, one `query()` per workflow thread — today one node is exactly one thread + one turn, so no process pool. Thread identity maps to the SDK session id. Rejected: raw CLI stream-json driver (re-implements the control protocol the SDK already types — same wire protocol).
- **System binary, not bundled**: the SDK's bundled CLI is explicitly overridden via `pathToClaudeCodeExecutable`, resolved from PATH at startup, overridable with `CODING_WORKFLOWS_CLAUDE_PATH`. Missing binary fails run start with a clear error, mirroring the installed-and-authenticated `codex` CLI requirement. No offline auth check is assumed; an auth error surfaces on the first turn in the activity feed.
- **Billing guard**: the child environment passed to the SDK is sanitized — `ANTHROPIC_API_KEY` is stripped — so billing can never silently switch from the subscription login to API credits.
- **Handover**: native structured output (`json_schema` output format with the existing handover schema); validated JSON arrives on the result message's structured output with SDK-side validation and retry. Retry exhaustion maps to the existing failed node status. Runtime check once that the schema's `["string","null"]` union validates (flagged by research as expected-fine-but-verify).
- **Skills**: listed via the SDK's `supportedCommands()` (name + description); `path`, `scope`, and `displayName` derived from the documented skills directory layout; `enabled` maps to the SDK skills filter. Invocation is a slash command in the prompt, pinned with the skills option. No typed skill input item exists on Claude — accepted emulation.
- **Models and effort**: listed via the SDK's `supportedModels()`, mapping onto the existing model-option contract; reasoning effort maps to Claude effort levels set per invocation.
- **Attention**: all five existing attention kinds served via the SDK's `canUseTool`/control-request mechanism (command/file approval, permission escalation, user input) and the elicitation control request; requests can stay pending while the browser answers. Patch-diff previews are computed client-side from Edit/Write tool inputs. Attention payloads remain backend-specific (`unknown` in the contract), as today.
- **Steer**: best-effort via streaming input (queued delivery, no same-turn guarantee — Codex's turn-id guard has no Claude equivalent). Accepted gap.
- **Contracts**: zero schema changes. Existing skill/model/handover/attention/activity contracts already fit both backends. Generated Codex bindings untouched.
- **Compatibility**: workflows are backend-bound. Nodes reference skills by path and models by id, both backend-specific; after flipping the backend, run-start skill validation fails with the existing clear error. No migration, no storage changes.

## Testing Decisions

Good tests here exercise external behavior through the seam, never SDK or protocol internals. Two seams, both confirmed with the developer:

- **Claude adapter at the process boundary** (the pattern the codebase already uses): instantiate the real Claude client with the real SDK, pointing `pathToClaudeCodeExecutable` at a fake `claude` executable speaking the stream-json protocol — the exact analogue of the existing fake app-server fixture used by the Codex client test. Covers skill/model listing, a full turn with structured handover output, attention round-trips via the approval callback, and environment sanitization (asserting the fake never receives the API key). Rejected: mocking the SDK — lower seam, couples tests to SDK internals instead of the protocol.
- **Scheduler against a stub `AgentClient`**: scheduler tests drive a stub implementation of the seam, proving the scheduler is backend-agnostic (and, by construction, that the Codex mapping left it). Existing pure-function scheduler tests are unaffected.
- The existing Codex client test against the fake app-server keeps passing with only the normalized-event assertions updated — it doubles as the proof that the Codex path survived the refactor.
- Prior art: the Codex client integration test with its fake app-server fixture; the scheduler restart/batching unit tests. Same test runner and style throughout.

## Out of Scope

- A settings UI for backend switching (env var only; UI is possible follow-up).
- Any third backend (Gemini CLI, etc.).
- Per-workflow or per-step backend selection — ruled out during design; handover never crosses backends.
- Migration of saved workflows between backends.
- Managing Claude authentication (login flows, key storage) — the app requires an already-authenticated install.

## Further Notes

- The upstream proposal is [issue #1 on frapsMatheus/CodingWorkflow](https://github.com/frapsMatheus/CodingWorkflow/issues/1), opened per CONTRIBUTING's issue-before-architecture rule. Maintainer feedback is pending; if it changes the design, this spec must be revised before implementation (the seam interface and the setting mechanism are the likely feedback targets).
- The new dependency (`@anthropic-ai/claude-agent-sdk`) must be flagged in the implementation PR per CONTRIBUTING's new-dependency rule; README requirements gain the Claude alternative in the same PR.
- The design research (operation-by-operation SDK mapping, skills/models listing details) lives in the wayfinder tracker's research files alongside the map, with citations to primary sources.

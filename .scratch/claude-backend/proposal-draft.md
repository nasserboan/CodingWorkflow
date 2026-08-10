# Proposal: support Claude Code as a second agent backend behind a global setting

> Opening this issue per CONTRIBUTING.md ("open an issue before a large change, breaking change, new dependency, or architectural change"). This is a design proposal for maintainer feedback before any implementation PR. I searched existing issues, PRs, branches, and forks first — nothing on multi-backend or Claude support exists yet.

## Problem

Coding Workflows is hard-wired to Codex. Every workflow run funnels through `apps/server/src/codex-client.ts`, and the scheduler itself speaks Codex: `detailForRequest` translates Codex JSON-RPC method names into attention kinds, `onCodexNotification` switches on Codex notification methods, and the handover JSON is extracted by parsing the final agent message text. Users who work with Claude Code (subscription-based, already installed and authenticated on their machine) can't use the app at all, and the coupling means any second backend today would fork the scheduler.

## Proposed design

**Dual backend, selected globally.** Codex stays the default; Claude Code becomes an alternative backend chosen by one app-wide setting. A workflow never mixes backends — handover never crosses them.

### 1. A thin provider seam: `AgentClient`

The scheduler and `index.ts` consume an interface instead of `CodexClient` directly:

- `start()` / `stop()`
- `listSkills(cwd, forceReload?) → SkillReference[]`
- `listModels() → ModelOption[]`
- `startThread(cwd) → { threadId }`
- `startTurn({ threadId, cwd, skill, prompt, model?, effort? }) → { turnId }`
- `waitForTurn(turnId) → { status, structuredOutput?, error? }`
- `interrupt(threadId, turnId)` / `steer(threadId, turnId, text)`
- Events: `activity`, `attention` (normalized to the existing `attentionKindSchema` kinds, with `respond`/`reject`), `skillsChanged`, `stderr`, `exit`

The seam sits **above** the event mapping: adapters emit already-normalized events. For Codex this is pure code motion — the notification/request translation moves from `scheduler.ts` into the Codex adapter, same logic, new home, no behavior change. The alternative (keeping the mapping in the scheduler and branching per backend) was rejected: it's a smaller first diff, but every future event kind forks into if-codex/if-claude inside the scheduler.

### 2. Global setting

`CODING_WORKFLOWS_BACKEND=codex|claude`, read in `apps/server/src/config.ts`, **default `codex`** — zero behavior change for existing users, and it follows the existing env-var pattern (`CODING_WORKFLOWS_DATA_DIR`). No new UI or persistence; a settings UI can be follow-up work. The browser learns the active backend from the `/api/session` bootstrap response (extended to `{ token, backend }`) so UI strings like "fresh Codex thread" become backend-aware. `/api/models` is already generic.

### 3. The Claude adapter

Built on `@anthropic-ai/claude-agent-sdk` (**new dependency** of `apps/server` — flagging per the contribution rules), driving the **machine's already-installed and authenticated `claude`**:

- `pathToClaudeCodeExecutable` points at the system binary, resolved from `PATH` at startup (overridable with `CODING_WORKFLOWS_CLAUDE_PATH`). The SDK's bundled CLI is explicitly not used — same philosophy as requiring an installed, logged-in `codex` CLI. Missing binary → run start fails with a clear error.
- The child environment is sanitized (`Options.env` without `ANTHROPIC_API_KEY`) so billing can never silently switch from the user's subscription login to API credits.
- Each workflow node is one thread + one turn today, so the adapter runs one `query()` in streaming-input mode per node — no process pool. `threadId` maps to the SDK `session_id`.
- **Handover** uses native structured output: `outputFormat: { type: 'json_schema', schema: HANDOVER_OUTPUT_SCHEMA }`; validated JSON arrives on the result message's `structured_output` (SDK-side validation + retry). Schema-validation exhaustion maps to the existing `failed` node status, same as a Codex turn failure.
- **Skills**: listed via `Query.supportedCommands()` (name + description); `path`/`scope`/`displayName` derived from the documented `.claude/skills/` directory layout. Invocation is a slash command in the prompt (`/skill-name args`), optionally pinned with the SDK `skills` option.
- **Models**: `Query.supportedModels()` maps nearly 1:1 onto `ModelOption`; reasoning effort maps to Claude effort levels (`low…max`) via `Options.effort`.
- **Attention**: all five existing attention kinds are served natively — command/file approval and user questions via the SDK's `canUseTool` control requests, elicitation via its `elicitation` control request — and can stay pending while the browser answers, like today.

Honest list of emulations and gaps on the Claude side:

- No typed "skill input item" — skill invocation rides in the prompt string.
- `steer` is best-effort via streaming input (queued, no same-turn guarantee like Codex's `expectedTurnId` guard).
- Sandbox `workspace-write` is composed from SDK sandbox settings + `acceptEdits` rather than a single mode.
- Patch-diff previews are computed client-side from Edit/Write tool inputs (no server-rendered diff).

Rejected mechanism alternative: a raw `claude` CLI stream-json driver (maximum structural parity with how `CodexClient` spawns `codex app-server`, but it would hand-reimplement the `control_request`/`control_response` protocol the SDK already types — it's the same wire protocol).

## What does not change

- `codex-client.ts` internals and the generated Codex bindings (`packages/contracts/src/generated/`) — untouched; `npm run generate:codex` flow unaffected.
- `packages/contracts` schemas: `SkillReference`, `ModelOption`, `Handover`, `attentionKindSchema`, `ActivityEntry` already fit both backends. Zero schema changes.
- All run/git/database semantics.
- Default behavior: with the env var unset, the app is byte-for-byte today's Codex app. The only Codex-path edit is the relocation of the scheduler's event mapping into the Codex adapter.

## Compatibility

**Workflows are effectively backend-bound.** Saved workflow nodes reference skills by path and models by id, both backend-specific. If `CODING_WORKFLOWS_BACKEND` flips, a workflow built against the other backend fails at run start via the existing skill validation ("Skill is no longer available: <name>" in `scheduler.ts`) — a clear, early error rather than a silent migration or mid-run failure. No migration of saved workflows is proposed; users who switch backends rebuild workflows against that backend's skills. No database or storage-format changes.

## Follow-up work (not in scope here)

- A settings UI for backend switching (instead of the env var).
- Any third backend.
- README "Requirements" gains the Claude alternative as part of the implementation PR (per the docs rule).

## Ask

Does this direction — a thin `AgentClient` seam, a global env-var setting defaulting to Codex, and an Agent-SDK-based Claude adapter driving the user's installed `claude` — fit where you want the project to go? Happy to adjust the seam or the setting mechanism before writing any code.

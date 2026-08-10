# Provider abstraction design

Type: grilling
Status: resolved
Blocked by: 03, 04

## Question

Lock the shape of the seam:

- The `AgentClient` interface the scheduler and `index.ts` consume (today: implicit — the CodexClient public surface). What is the minimal common interface both backends implement?
- Where the global backend setting lives (`apps/server/src/config.ts` env var vs a settings UI) and how the web app learns which backend is active.
- How the app locates the system-installed `claude` binary (for `pathToClaudeCodeExecutable`) and verifies it is authenticated before a run — the Claude analogue of the "installed and authenticated codex CLI" requirement.
- How backend-specific events normalize into the existing `attentionKindSchema` / `ActivityEntry` stream so the browser UI stays backend-agnostic.
- What changes (if any) land in `packages/contracts` — and what explicitly does not change on the Codex path.

Output: the design section of the future upstream proposal, concrete enough that a maintainer can say yes/no to it.

## Answer

Resolved 2026-08-09 (grilling; setting location chosen by the user, remaining shape decided-and-disclosed). Grounded in a full read of `scheduler.ts` and `index.ts` — the real consumption surface.

### Seam: normalize at the adapter, scheduler goes backend-agnostic

Key observation: the scheduler is not Codex-agnostic today — `detailForRequest` translates Codex JSON-RPC method names into `attentionKindSchema` kinds, `onCodexNotification` switches on Codex notification methods, and the handover is extracted by JSON-parsing the final agent message text. The seam therefore sits **above** that mapping: an `AgentClient` interface whose implementations emit already-normalized events, and the Codex-specific translation moves from `scheduler.ts` into the Codex adapter (pure code motion, no behavior change).

`AgentClient` (consumed by scheduler + `index.ts`):

- `start()` / `stop()`
- `listSkills(cwd, forceReload?) → SkillReference[]`
- `listModels() → ModelOption[]`
- `startThread(cwd) → { threadId }`
- `startTurn({ threadId, cwd, skill, prompt, model?, effort? }) → { turnId }`
- `waitForTurn(turnId) → { status, structuredOutput?, error? }` — Codex adapter parses the final agent-message text (logic moved from scheduler); Claude adapter passes the result message's `structured_output` through. Scheduler keeps validating with `handoverSchema`.
- `interrupt(threadId, turnId)`, `steer(threadId, turnId, text)` (Claude: `streamInput`, best-effort per the mechanism ticket)
- Events: `activity { kind: 'agent'|'command'|'output'|'error', text, threadId }`, `attention { requestId, threadId, kind: AttentionKind, title, detail, payload, respond(response), reject(code, message) }`, `skillsChanged`, `stderr`, `exit`

Rejected: keeping the mapping in the scheduler and branching per backend — smaller first diff, but every future event kind forks into if-codex/if-claude inside the scheduler; upstream reviewability is worse than one honest interface.

Claude implementation notes (from the mechanism ticket): today each node is exactly one thread + one turn, so `ClaudeClient.startThread`+`startTurn` = one `query()` in streaming-input mode per node — no process pool complexity; `canUseTool`/control requests feed the `attention` event; `threadId` = `session_id`.

### Global setting

`CODING_WORKFLOWS_BACKEND=codex|claude` read in `apps/server/src/config.ts`, **default `codex`** — zero behavior change for existing users, matches the repo's existing env-var pattern (`CODING_WORKFLOWS_DATA_DIR`), no new UI. Rejected: SQLite-persisted settings UI (nicer switching, but endpoint+UI+persistence inflates the upstream diff; can be follow-up work in the proposal).

The web app learns the active backend from the `/api/session` bootstrap response, extended to `{ token, backend }` — UI strings like "fresh Codex thread" become backend-aware. `/api/models` is already generic.

### Locating and trusting the installed `claude`

Resolve the binary from `PATH` at startup, overridable with `CODING_WORKFLOWS_CLAUDE_PATH`; pass it as `pathToClaudeCodeExecutable`, with the sanitized `Options.env` (no `ANTHROPIC_API_KEY`) from the mechanism ticket. If the binary is missing, run start fails with a clear error (mirrors the "installed and authenticated codex CLI" requirement). Auth verification: no offline check is assumed — implementation may use a cheap CLI status command if one exists; otherwise the first turn's auth error surfaces in the activity feed. README Requirements gains the Claude alternative.

### Contracts

No schema changes: `SkillReference`, `ModelOption`, `Handover`, `attentionKindSchema`, `ActivityEntry` already fit both backends (attention `payload` stays `unknown`/backend-specific; the browser renders Claude payloads with its own diff preview per the lifecycle research). Generated Codex bindings untouched; Claude types come from `@anthropic-ai/claude-agent-sdk` (new dependency of `apps/server` — flagged in the proposal per CONTRIBUTING's new-dependency rule).

### Untouched on the Codex path

`codex-client.ts` internals, the generated bindings, all run/git/database semantics, and default behavior (`backend=codex`). The only Codex-side edit is relocating the notification/request mapping out of the scheduler — same logic, new home.

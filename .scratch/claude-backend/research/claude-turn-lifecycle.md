# Claude Code equivalents for the CodexClient turn lifecycle

Researched 2026-08-09 against primary sources only:

- [TS-REF] https://code.claude.com/docs/en/agent-sdk/typescript (canonical; docs.claude.com/en/api/agent-sdk/typescript 301-redirects here)
- [CLI] https://code.claude.com/docs/en/cli-reference
- [STRUCT] https://code.claude.com/docs/en/agent-sdk/structured-outputs
- [STREAM] https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode
- [PERM] https://code.claude.com/docs/en/agent-sdk/permissions
- [INPUT] https://code.claude.com/docs/en/agent-sdk/user-input
- [SESS] https://code.claude.com/docs/en/agent-sdk/sessions
- [SKILLS] https://code.claude.com/docs/en/agent-sdk/skills
- [DTS] `@anthropic-ai/claude-agent-sdk@0.3.226` published `sdk.d.ts` (npm tarball, extracted and read directly). Every type name below was verified in this file.

Key architectural fact up front: the CLI's `--input-format stream-json` / `--output-format stream-json` wire protocol is exactly what the TS SDK speaks to its bundled CLI. The bidirectional `control_request` / `control_response` envelope (`SDKControlRequest = { type: 'control_request', request_id, request }`, `SDKControlResponse = { type: 'control_response', response }`) is published in `sdk.d.ts` [DTS], so the "CLI path" and the "SDK path" are the same protocol; the SDK is a typed client for it. A custom CLI driver reimplements what the SDK gives you for free.

---

## 1. Long-lived server process + `initialize` handshake

Codex: one `codex app-server --listen stdio://` process multiplexing many threads; JSON-RPC `initialize` + `initialized`.

- **SDK**: `query({ prompt, options })` spawns one bundled CLI process per session and returns `Query extends AsyncGenerator<SDKMessage, void>` [TS-REF]. Handshake is internal; you can read it via `Query.initializationResult(): Promise<SDKControlInitializeResponse>` [TS-REF] or the first emitted message, `SDKSystemMessage { type: 'system', subtype: 'init', session_id, cwd, tools, model, permissionMode, skills: string[], slash_commands, capabilities?: string[], ... }` [DTS]. `capabilities` is the feature-detection surface (e.g. `'interrupt_receipt_v1'`, `'interrupt_cancel_queued_v1'`) [DTS].
- **CLI**: `claude -p --input-format stream-json --output-format stream-json` [CLI]. First stdout line is the `system`/`init` message. The client-side initialize exists as `SDKControlInitializeRequest { subtype: 'initialize', hooks?, systemPrompt?, skills?, ... }` sent as a `control_request` over stdin [DTS].
- **Verdict: emulation possible (structural difference).** There is no single server multiplexing N threads; it is one process per session. A `ClaudeClient` must manage a process pool keyed by workflow-thread, or run one process per step and rejoin context with `resume`. Everything else about "long-lived stdio JSONL process" maps 1:1.

## 2. `thread/start` (cwd, approvalPolicy `on-request`, sandbox `workspace-write`)

- **SDK**: there is no separate thread-create call; starting a `query()` creates the session. Mapping:
  - `cwd` → `Options.cwd: string` [TS-REF][DTS line 1413].
  - `approvalPolicy: "on-request"` → `Options.permissionMode: 'default'` plus a `canUseTool` callback: "No auto-approvals; unmatched tools trigger your `canUseTool` callback" [PERM]. Modes are `'default' | 'dontAsk' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'auto'` [PERM][DTS].
  - `sandbox: "workspace-write"` → `Options.sandbox: SandboxSettings` with `{ enabled, failIfUnavailable, autoAllowBashIfSandboxed, allowUnsandboxedCommands, network: { allowedDomains, ... }, filesystem: { allowWrite, denyWrite, denyRead, allowRead } }` [DTS SandboxSettingsSchema]. `filesystem.allowWrite` scoped to the workspace approximates Codex's `workspace-write`. Complementary: `permissionMode: 'acceptEdits'` auto-approves file ops "only to paths inside the working directory or `additionalDirectories`" [PERM].
  - The thread id is `session_id` from the init message / result message [SESS]; later turns reattach with `Options.resume: string` (+ `forkSession: boolean` to branch) [SESS][DTS].
- **CLI**: cwd = process working directory (plus `--add-dir`); `--permission-mode default`; `--session-id <uuid>` / `--resume` / `--fork-session`; sandbox config via `--settings` JSON [CLI].
- **Verdict: native fit** for cwd/approval/session identity; **emulation** for the exact `workspace-write` semantics (compose `SandboxSettings.filesystem.allowWrite` + `acceptEdits`; the knobs are finer-grained but not a named preset).

## 3. `turn/start` (skill input item, model, effort, `outputSchema`)

- **prompt** → `query({ prompt })`, or in streaming mode yield an `SDKUserMessage { type: 'user', message: MessageParam, parent_tool_use_id: null }` [DTS][STREAM].
- **skill input item** → **hard gap as a typed input item; emulation is easy.** There is no `{ type: 'skill' }` input item. Skills are filesystem artifacts (`.claude/skills/<name>/SKILL.md`), discovered via `settingSources: ['user','project']`, gated by `Options.skills: string[] | 'all'` [SKILLS][DTS line 2010]; they are "Model-invoked: Claude autonomously chooses when to use them" [SKILLS]. Emulation: `skills: ["<name>"]` to make only that skill available + name it in the prompt (or use the `/skill-name` slash form in the prompt text). The `skills` list appears back in the init message for verification [DTS].
- **model** → `Options.model` [TS-REF]; CLI `--model` [CLI]. Mid-session: `Query.setModel(model?)` (streaming input mode only) [TS-REF][DTS]. Model catalog: `Query.supportedModels(): Promise<ModelInfo[]>` [TS-REF] (replaces Codex `model/list`).
- **reasoning effort** → `Options.effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | number` [DTS line 1688]; CLI `--effort low|medium|high|xhigh|max|ultracode` [CLI]. Native fit.
- **`outputSchema`** → **native fit.** `Options.outputFormat: { type: 'json_schema', schema }` (`OutputFormat = JsonSchemaOutputFormat`, `OutputFormatType = 'json_schema'` [DTS]); validated JSON lands on the result message's `structured_output` field, with SDK-side validation and re-prompting; failure subtype `error_max_structured_output_retries`; schemas are JSON Schema draft-07 [STRUCT]. `HANDOVER_OUTPUT_SCHEMA` passes as-is (objects/arrays/enums/required/additionalProperties are supported; note `["string","null"]` union types — draft-07 core, expected fine, verify once at runtime). CLI: `--json-schema '<schema>'` (print mode only) [CLI].
- **Verdict: native fit** for model/effort/outputSchema; **emulation** for the skill item.

## 4. Waiting for `turn/completed`

- **SDK**: iterate the `Query` async generator until `SDKResultMessage { type: 'result' }`; check `subtype === 'success'` and read `structured_output`, `total_cost_usd`, `session_id` [TS-REF][STRUCT][SESS]. Error subtypes include `error_max_turns`, `error_max_structured_output_retries` [STRUCT][STREAM]. In single-shot mode `query()` throws after yielding an error result [STREAM].
- **CLI**: read stdout JSONL until a `{"type":"result"}` line [CLI stream-json output].
- **Verdict: native fit.** Same shape as `CodexClient.waitForTurn`, minus a separate notification channel: result-of-iteration instead of `turn/completed` event.

## 5. `turn/interrupt`

- **SDK**: `Query.interrupt(): Promise<SDKControlInterruptResponse | undefined>` (streaming input mode only) [TS-REF][DTS]. On CLIs with `interrupt_receipt_v1` the response carries `still_queued: string[]` (uuids of queued messages that will still run); `SDKControlInterruptRequest { subtype: 'interrupt', cancel_queued?: boolean }` also cancels the queue when `cancel_queued: true` (`interrupt_cancel_queued_v1`) [DTS].
- **CLI**: write `{"type":"control_request","request_id":"...","request":{"subtype":"interrupt"}}` on stdin (the `SDKControlRequest` envelope published in [DTS]); or kill the process.
- **Verdict: native fit** (SDK); CLI-direct works via the typed control protocol.

## 6. `turn/steer` (inject text mid-turn)

- **SDK**: no API named steer, and nothing takes an `expectedTurnId`. The mechanism is streaming input: yield another `SDKUserMessage` from the prompt AsyncIterable, or call `Query.streamInput(stream: AsyncIterable<SDKUserMessage>)` while the turn runs [TS-REF][DTS line 2634]. Docs frame this exactly as steering: "Interrupt the agent mid-task: send a cancel signal or change direction while Claude is working; Provide additional context: add information Claude needs without waiting for it to ask" [INPUT], and streaming mode supports "Queued Messages… with ability to interrupt" [STREAM]. The `sdk.d.ts` interrupt docs describe queued async user messages being coalesced/folded into the imminent turn [DTS], i.e. delivery is queue-then-fold, not a turn-scoped injection with an expected-turn guard. `SDKUserMessage.shouldQuery?: boolean` controls whether an injected message triggers a turn or merges into the next one [DTS].
- **CLI**: with `--input-format stream-json`, write another `{"type":"user","message":{...}}` line mid-run; `--replay-user-messages` re-emits them on stdout for acknowledgment [CLI].
- **Verdict: emulation possible, close.** Text reaches the live session mid-turn via streaming input; what's missing vs Codex is the `expectedTurnId` compare-and-swap and a guarantee of same-turn (vs next-turn) delivery.

## 7. Server→client approvals answered by a UI

All approval traffic arrives through one funnel: the `canUseTool` callback (SDK) = `control_request` `subtype: 'can_use_tool'` (wire). Callback: `canUseTool(toolName, input, { signal, suggestions })` returning `PermissionResult = { behavior: 'allow', updatedInput?, updatedPermissions?, ... } | { behavior: 'deny', message, interrupt?, ... }` [INPUT][DTS line 2191]. The callback "can stay pending indefinitely" — a browser round-trip is fine [INPUT]. Mapping to `attentionKindSchema`:

| Codex attention kind | Claude equivalent | Verdict |
|---|---|---|
| command approval (`execCommandApproval`) | `canUseTool` with `toolName === 'Bash'`, `input.command` / `input.description` [INPUT]. Wire: `SDKControlPermissionRequest { subtype: 'can_use_tool', tool_name, input, tool_use_id, permission_suggestions?, decision_reason?, ... }` [DTS] | **native fit** |
| file/patch approval (`applyPatchApproval`) | `canUseTool` with `toolName 'Edit' | 'Write'`, input `{ file_path, old_string, new_string }` / `{ file_path, content }` [INPUT]. No server-rendered unified diff; UI computes its own preview from old/new strings | **native fit** (approval), **emulation** (diff rendering) |
| permission escalation (retry outside sandbox) | surfaces as a `can_use_tool` request whose `decision_reason_type` includes `'sandboxOverride'` [DTS]; sandbox retry policy via `SandboxSettings.allowUnsandboxedCommands` [DTS] | **emulation possible** — signal exists, but no dedicated "rerun this exact failed command unsandboxed" request/response pair like Codex's |
| user input (free-form question) | `AskUserQuestion` tool → same `canUseTool` funnel with `toolName === 'AskUserQuestion'`; input `{ questions: [{ question, header, options: [{label, description}], multiSelect }] }`, answered by returning `behavior: 'allow'` with `updatedInput: { questions, answers, response? }` [INPUT] | **native fit** (multiple-choice + free text via `response`/custom labels) |
| elicitation (MCP form) | wire: `SDKControlElicitationRequest { subtype: 'elicitation', mcp_server_name, message, mode?: 'form' | 'url', requested_schema?, ... }` [DTS]; plus `Elicitation` / `ElicitationResult` hook events [DTS HookEvent]. Also generic `SDKControlRequestUserDialogRequest { subtype: 'request_user_dialog', dialog_kind, payload }` [DTS] | **native fit** at protocol level |

Caveats that matter for a UI-driven approver [PERM]:
- `canUseTool` is a fallthrough: allow rules, `acceptEdits`, `bypassPermissions` resolve calls before it fires. For CodexClient's "on-request" semantics, run `permissionMode: 'default'` with empty `allowedTools` so everything prompts.
- "Approve and remember" = echo back `suggestions` entries in `updatedPermissions` (`PermissionUpdate`, destination e.g. `localSettings`) [INPUT][DTS].
- CLI-only alternative without the control protocol: `--permission-prompt-tool <mcp_tool>` routes prompts to an MCP tool you host [CLI].

## 8. Streaming activity (agent messages, commands, command output)

- **Agent messages**: `SDKAssistantMessage` (`type: 'assistant'`) with text/thinking/tool_use content blocks; token-level deltas via `Options.includePartialMessages: true` → `SDKPartialAssistantMessage { type: 'stream_event', event: BetaRawMessageStreamEvent, ... }` [TS-REF][DTS]. CLI: `--output-format stream-json --include-partial-messages` [CLI].
- **Commands**: `tool_use` blocks in assistant messages (`name: 'Bash'`, `input.command`); or the `PreToolUse` hook for a guaranteed pre-execution event [PERM][DTS HookEvent].
- **Command output**: tool results arrive as user-role messages; `SDKUserMessage.tool_use_result?: unknown` carries "the tool's full Output object, not the string content sent to the model" [DTS]; `PostToolUse` / `PostToolUseFailure` hooks give structured completion events [DTS HookEvent].
- **Verdict: native fit.** Richer than Codex's notification stream (hooks add `Notification`, `PermissionRequest`, `Stop`, `TaskCreated/TaskCompleted`, etc. [DTS HookEvent]).

## 9. Bonus: other CodexClient methods

- `listModels` → `Query.supportedModels(): Promise<ModelInfo[]>` [TS-REF]. Native.
- `listSkills` → **partial gap**: no rich list API. The init `SDKSystemMessage.skills: string[]` gives names only (user-invocable ones) [DTS][SKILLS]; paths/descriptions must be read from `.claude/skills/*/SKILL.md` yourself. Emulation: trivial filesystem scan.
- `respond`/`respondError` → answering `control_request`s: handled inside the SDK by returning from `canUseTool`/hook callbacks; on the raw CLI, write `SDKControlResponse { type: 'control_response', response }` [DTS].
- `stop` → `Query.close()`, `Options.abortController` [TS-REF].

## Bottom line

- **Native fits**: process-per-session stdio JSONL with typed init; cwd/permission-mode/session-id; model + effort; structured output (`outputFormat` / `--json-schema` → `structured_output`); turn completion via result message; interrupt (with receipt); all five approval kinds through `canUseTool` + elicitation control requests; activity streaming (better than Codex's).
- **Emulations**: one-process-per-thread pool instead of one multiplexed server; `workspace-write` composed from `SandboxSettings` + `acceptEdits`; forced skill invocation via `skills: [name]` + prompt mention; steer via streaming-input message queue/fold; sandbox-escalation UX from `decision_reason_type: 'sandboxOverride'`; diff preview for patch approval computed client-side.
- **Hard gaps**: a typed `{ type: 'skill' }` input item; `turn/steer`'s `expectedTurnId` guard / guaranteed same-turn injection; a dedicated "retry without sandbox" approval request; a skills-list RPC with paths+descriptions.

Recommendation implied by the evidence: build `ClaudeClient` on `@anthropic-ai/claude-agent-sdk` in streaming input mode (one `query()` per workflow thread) rather than driving the raw CLI — the stream-json control protocol is exactly what the SDK already implements and types.

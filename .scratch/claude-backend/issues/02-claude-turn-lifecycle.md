# Claude equivalents for the CodexClient turn lifecycle

Type: research
Status: resolved

## Question

For each operation `apps/server/src/codex-client.ts` exposes to the scheduler, what is the Claude Code equivalent — via the TypeScript Agent SDK (`@anthropic-ai/claude-agent-sdk`) and via the `claude` CLI with `--input-format/--output-format stream-json`?

Surface to map, one by one:

- long-lived server process + `initialize` handshake (Codex: `codex app-server` over stdio JSONL)
- `thread/start` (cwd, approval policy `on-request`, sandbox `workspace-write`)
- `turn/start` with a skill input item, model, reasoning effort, and `outputSchema` (the structured handover JSON — see `HANDOVER_OUTPUT_SCHEMA`)
- waiting for `turn/completed`
- `turn/interrupt` and `turn/steer` (inject text mid-turn)
- server→client requests the app answers in the browser: command approval, file/patch approval, permission escalation, user input, elicitation (see `attentionKindSchema` in `packages/contracts/src/index.ts`)
- streaming activity: agent messages, commands, command output

For each: exact API/flag name, and whether it's a native fit, an emulation, or a hard gap (especially: structured output schema, steering, and approval callbacks). Primary sources only (Anthropic docs, SDK types).

## Answer

Full findings, per operation with citations: [.scratch/claude-backend/research/claude-turn-lifecycle.md](../research/claude-turn-lifecycle.md). Sources: code.claude.com docs (typescript ref, cli-reference, structured-outputs, streaming-vs-single-mode, permissions, user-input, sessions, skills) and the published `sdk.d.ts` from `@anthropic-ai/claude-agent-sdk@0.3.226`.

Key fact: the CLI's `--input-format/--output-format stream-json` control protocol (`control_request`/`control_response`) is exactly what the TS SDK speaks internally, and it's fully typed in the published `sdk.d.ts` — so the SDK path and CLI path are the same protocol; use the SDK.

- **Native fits**: cwd/permission-mode/session identity (`Options.cwd`, `permissionMode: 'default'`, `session_id` + `resume`/`forkSession`); model + effort (`Options.model`, `Options.effort` / `--model`, `--effort`); the handover `outputSchema` (`Options.outputFormat: { type: 'json_schema', schema }` / `--json-schema`, result lands in `SDKResultMessage.structured_output` with validation + retry); turn completion (iterate `Query` until `type: 'result'`); interrupt (`Query.interrupt()` with `still_queued` receipt); all five attention kinds (command/file approval + AskUserQuestion via the `canUseTool` callback = wire `subtype: 'can_use_tool'`; elicitation via `subtype: 'elicitation'` control request); activity streaming (`assistant` messages, `tool_use` blocks, `tool_use_result`, `includePartialMessages`, hooks).
- **Emulations**: one CLI process per workflow thread instead of one multiplexed app-server; sandbox `workspace-write` composed from `Options.sandbox` (`SandboxSettings.filesystem.allowWrite`) + `acceptEdits`; forced skill invocation via `Options.skills: ["<name>"]` + naming it in the prompt (skills are model-invoked, no typed skill input item); steer via streaming input (yield another `SDKUserMessage` / `Query.streamInput()` — queue-then-fold delivery); sandbox-escalation UX from `can_use_tool`'s `decision_reason_type: 'sandboxOverride'`; patch-diff preview computed client-side from Edit/Write inputs.
- **Hard gaps**: a `{ type: 'skill' }` input item; `turn/steer`'s `expectedTurnId` guard / guaranteed same-turn injection; a dedicated "retry without sandbox" approval request/response pair; a skills-list RPC returning paths+descriptions (init message gives names only — scan `.claude/skills/` yourself).

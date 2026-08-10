# Integration mechanism and structured handover

Type: grilling
Status: resolved
Blocked by: 02

## Question

Two decisions the research on the turn lifecycle feeds:

1. **Mechanism**: does the Claude backend run in-process via the Agent SDK, or as a spawned `claude` CLI subprocess speaking stream-json (mirroring how CodexClient spawns `codex app-server`)? Weigh: parity with the existing process model, approval-callback ergonomics, version pinning, upstream's "small direct change" preference.
   Constraint (map Notes, 2026-08-09): the backend must drive the **machine's installed & authenticated `claude`** (subscription auth) — verify whether the Agent SDK ships its own CLI executable and, if so, how to point it at the system install; decide how to keep an inherited `ANTHROPIC_API_KEY` from silently switching billing to API credits.

## Answer

Resolved 2026-08-09 with the user (grilling), on top of [Claude equivalents for the CodexClient turn lifecycle](02-claude-turn-lifecycle.md).

**1. Mechanism: Agent SDK driving the system-installed `claude`.**
`ClaudeClient` is built on `@anthropic-ai/claude-agent-sdk` in streaming-input mode (one `query()` per workflow thread), with:
- `pathToClaudeCodeExecutable` pointing at the machine's installed `claude` — verified in the published `sdk.d.ts` 0.3.226 line 1752: *"Uses the built-in executable if not specified"*, so the default (bundled CLI) is explicitly overridden to honor the "use what's already installed and authenticated" constraint;
- a **sanitized child environment** via `Options.env` (sdk.d.ts line 1475): `ANTHROPIC_API_KEY` is stripped so billing can never silently switch from the subscription login to API credits.

Rejected: *SDK + bundled CLI* (not the binary the user installed; version skew vs their `claude`), and *raw CLI stream-json driver* (maximum structural parity with CodexClient, but reimplements by hand the `control_request`/`control_response` protocol the SDK already types — same wire protocol, per the research).

**2. Handover: native structured output.**
`Options.outputFormat: { type: 'json_schema', schema: HANDOVER_OUTPUT_SCHEMA }`; the validated JSON arrives on the result message's `structured_output`, with SDK-side validation + re-prompting built in. On `error_max_structured_output_retries` the node run maps to the existing `failed` status, same as a Codex turn failure. No emulation needed. Implementation note: confirm once at runtime that the schema's `["string","null"]` union (draft-07) validates — flagged by the research as expected-fine-but-verify.
2. **Handover**: how does a Claude turn reliably produce the structured handover JSON (`HANDOVER_OUTPUT_SCHEMA`) that inter-step handover depends on? If there is no native output-schema support, pick the emulation (schema-in-prompt + validate/retry, a final forced tool call, or something the research surfaces) and its failure behavior.

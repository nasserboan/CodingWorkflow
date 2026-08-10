# Map: Claude backend for Coding Workflows

Label: wayfinder:map

## Destination

A dual-backend design — Claude Code alongside Codex, selected by a **global app setting** — locked and written up as a **proposal issue on upstream frapsMatheus/CodingWorkflow**, ready to implement once the maintainer weighs in. Implementation itself is a follow-up effort, not this map.

## Notes

- App today: browser (React Flow) → Fastify server → `codex app-server` over stdio JSONL. The whole Codex coupling funnels through `apps/server/src/codex-client.ts` (289 lines) plus the generated typings in `packages/contracts/src/generated/`. The scheduler (`apps/server/src/scheduler.ts`) and `index.ts` consume: `listSkills`, `listModels`, `startThread`, `startTurn` (with `HANDOVER_OUTPUT_SCHEMA` for structured handover), `waitForTurn`, `interrupt`, `steer`, plus `request`/`notification` events that feed the approval/attention UI.
- Standing preferences (from grilling, 2026-08-09):
  - **Dual-backend**, not a Claude-only fork.
  - Backend chosen **globally** (app setting), never per workflow or per step — handover never crosses backends.
  - Intended as a **PR to upstream**: abstraction must be clean, Codex path untouched, follow CONTRIBUTING.md ("open an issue before an architectural change" — that issue *is* this map's destination).
  - **Auth (2026-08-09)**: o backend Claude apenas instancia o Claude Code **já instalado e autenticado** na máquina do usuário (subscription), espelhando como o app usa o `codex` CLI logado. Nunca gerenciar auth própria nem consumir créditos de API — inclusive: um `ANTHROPIC_API_KEY` herdado via `env: process.env` desviaria a cobrança para créditos silenciosamente; o design precisa neutralizar isso.
- Skills every session should consult: `/grilling`, `/domain-modeling` for decision tickets; `/research` for research tickets.
- Upstream style: "prefer a small direct change over a new abstraction" — keep the provider seam as thin as the Claude gap allows.

## Decisions so far

<!-- one line per closed ticket: gist + link -->

- [Upstream prior art on multi-backend support](issues/01-upstream-prior-art.md) — nenhum prior art: zero issues/PRs/forks no upstream (open-sourced 2026-08-08, um commit), nenhuma menção a Claude/Anthropic; a proposta será a primeira do tipo.
- [Claude skills discovery and model listing](issues/03-claude-skills-and-models.md) — o Agent SDK cobre quase tudo nativamente: `Query.supportedCommands()` lista skills (sem `path`/`scope`/`displayName` — derivar do filesystem), invocação é `"/skill-name args"` no prompt, e `Query.supportedModels()` é quase 1:1 com `ModelOption` (efforts `low..max` via `Options.effort`/`--effort`).
- [Claude equivalents for the CodexClient turn lifecycle](issues/02-claude-turn-lifecycle.md) — SDK TS e CLI stream-json são o mesmo protocolo; fits nativos: `outputFormat: json_schema` (handover passa como está), `Query.interrupt()`, os 5 tipos de attention via `canUseTool` (pode ficar pendente aguardando o browser); emulações: pool processo-por-thread (sem app-server multiplexado), steer via `streamInput()` sem guarda de turn; recomendação: SDK em streaming-input mode, um `query()` por thread.
- [Integration mechanism and structured handover](issues/04-integration-mechanism-and-handover.md) — Agent SDK dirigindo o `claude` do sistema: `pathToClaudeCodeExecutable` aponta pro binário instalado (senão o SDK usa um CLI embutido) e `Options.env` sanitizado remove `ANTHROPIC_API_KEY` (billing sempre na subscription); handover via `outputFormat: json_schema` nativo, falha de schema → status `failed` do node.
- [Provider abstraction design](issues/05-provider-abstraction-design.md) — interface `AgentClient` com eventos normalizados (o mapeamento Codex sai do scheduler para o adapter — code motion, sem mudança de comportamento); setting global via `CODING_WORKFLOWS_BACKEND=codex|claude` (default codex), backend exposto em `/api/session`; binário resolvido do PATH com override `CODING_WORKFLOWS_CLAUDE_PATH`; zero mudança nos contracts.
- [Draft and open the upstream proposal issue](issues/06-upstream-proposal-issue.md) — proposta revisada pelo usuário e postada como [frapsMatheus/CodingWorkflow#1](https://github.com/frapsMatheus/CodingWorkflow/issues/1); compatibilidade travada: workflows são backend-bound, falham no `validateSkills` do run-start com erro claro, sem migração. **Destino do mapa alcançado** — próximo esforço: `/to-spec` + `/to-tickets` após feedback do maintainer.

## Not yet specified

(empty — destination reached; no open tickets remain)

## Out of scope

- Per-workflow or per-step backend selection — ruled out; global setting chosen at charting (2026-08-09).
- The implementation and the PR itself — next effort, after maintainer feedback on the proposal issue.
- Any third backend (Gemini CLI, etc.).

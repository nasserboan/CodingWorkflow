# Claude Code: skill discovery, skill invocation, model listing, reasoning effort

Researched 2026-08-09 against docs (code.claude.com, redirect targets of docs.claude.com) and the published SDK types (`@anthropic-ai/claude-agent-sdk@0.3.226`, `sdk.d.ts` from the npm tarball). Local CLI verified at Claude Code v2.1.220 (`claude --help`).

Sources:
- S1: https://code.claude.com/docs/en/skills (Agent Skills in Claude Code)
- S2: https://code.claude.com/docs/en/agent-sdk/skills (Skills in the SDK)
- S3: https://code.claude.com/docs/en/agent-sdk/typescript (TS SDK reference)
- S4: https://code.claude.com/docs/en/agent-sdk/slash-commands (Slash commands in the SDK)
- S5: https://code.claude.com/docs/en/cli-reference (CLI flags)
- S6: https://code.claude.com/docs/en/model-config (Model configuration)
- S7: `sdk.d.ts` in https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk/-/claude-agent-sdk-0.3.226.tgz

## 1. Skill discovery and enumeration

### Where skills live (S1)

| Level | Location | Applies to |
|---|---|---|
| Enterprise | managed settings | all users in org |
| Personal (user) | `~/.claude/skills/<skill-name>/SKILL.md` | all projects |
| Project | `.claude/skills/<skill-name>/SKILL.md` | this project |
| Plugin | `<plugin>/skills/<skill-name>/SKILL.md` | where plugin enabled |

- Project skills load from `.claude/skills/` in the start directory **and every parent up to the repo root**; nested `.claude/skills/` below the start dir load lazily, the first time Claude touches a file in that subdirectory (S1).
- Name collisions: enterprise > personal > project; any level overrides a bundled skill; plugin skills are namespaced `plugin-name:skill-name` so they can't collide (S1).
- Legacy `.claude/commands/*.md` files still work and create the same `/name` commands ("Custom commands have been merged into skills", S1).
- Skill directories are file-watched; changes to `SKILL.md` are picked up live within a session (S1).

### SKILL.md frontmatter (S1, frontmatter reference)

Fields (all optional except the file itself): `name`, `description`, `disable-model-invocation`, `user-invocable`, `allowed-tools`, `disallowed-tools`, `context` (e.g. `fork` = run in subagent), `agent`, `model`, `hooks`, `arguments`, `argument-hint`, `metadata` (free-form map), `license`, `compatibility`. The Agent Skills open-standard subset (also valid for claude.ai / Skills API) is `name, description, license, compatibility, metadata, allowed-tools` (S1).

Important nuance: for personal/project skills, frontmatter `name` sets **only the display label shown in skill listings**; the `/command` comes from the directory name. For plugin skills `name` sets the last command segment (S1, "Skill and command naming").

### Programmatic listing — the SDK does expose one

There is **no filesystem-scan requirement and no REST endpoint**; the Agent SDK exposes listing on the `Query` object (S7):

```ts
supportedCommands(): Promise<SlashCommand[]>   // doc comment: "Get the list of available skills for the current session"
reloadSkills(): Promise<SDKControlReloadSkillsResponse>  // { skills: SlashCommand[] } — "Reload skills from disk and return the refreshed skill list"

type SlashCommand = {
  name: string;          // "Skill name (without the leading slash)"
  description: string;
  argumentHint: string;
  aliases?: string[];
}
```

Additionally the `system`/`init` message at stream start carries `skills: string[]` (user-invocable skill names only; `user-invocable: false` skills load but are omitted) and `slash_commands: string[]` (S2, S4, S7 `SDKSystemMessage`). A mid-session `SDKCommandsChangedMessage` pushes the refreshed command list when skills are discovered dynamically (S7).

Discovery is driven by `settingSources` + `cwd`: with default `query()` options the SDK loads user and project sources, i.e. `~/.claude/skills/`, `<cwd>/.claude/skills/`, and parents up to the repo root. If you set `settingSources` explicitly, include `'user'`/`'project'` or skills are not loaded (S2). "Skills must be created as filesystem artifacts. The SDK does not provide a programmatic API for registering Skills." (S2)

### Mapping to `SkillReference` {name, path, description, displayName, scope, enabled}

| Field | Claude source | Gap |
|---|---|---|
| `name` | `SlashCommand.name` (directory name; `plugin:skill` for plugins) | — |
| `path` | **not exposed** by `supportedCommands()` | derive by resolving `name` against the known roots (`~/.claude/skills/<name>`, `<cwd>/../.claude/skills/<name>`, plugin dirs from init `plugins[].path`), or scan the filesystem yourself |
| `description` | `SlashCommand.description` | — |
| `displayName` | frontmatter `name` (display label per S1) — requires reading SKILL.md; not in `SlashCommand` | optional |
| `scope` | **not in the listing**; infer from which directory the skill resolved to (user/project/plugin). (`getContextUsage()` returns `skills.skillFrontmatter[].source`, S7, but that's a token-usage view) | infer |
| `enabled` | no per-skill flag; the SDK `skills` option (`'all' \| string[] \| []`) is the enable filter, and `--disable-slash-commands` kills all (S2, S5) | model as "listed ⇒ enabled" |

Practical recipe for the orchestrator: start a query (or a cheap `maxTurns: 1` init), read `supportedCommands()` / the init `skills` array for name+description, and only touch the filesystem if you need `path`/`scope`/`displayName`.

## 2. Invoking a specific skill for a turn

Codex's `{type:"skill", name, path}` input item has two Claude equivalents:

1. **Slash command in the prompt string** (the direct analogue): pass `"/skill-name args"` as the prompt. "Send slash commands by including them in your prompt string, just like regular text" — e.g. `query({ prompt: "/fix-issue 123 high", ... })` (S4). Same works headless: `claude -p "/skill-name args"`; v2.1.220 `--help` confirms "Skills still resolve via /skill-name" even with context loading disabled. Arguments bind to `$ARGUMENTS`/`$0`/`$1`/named `arguments` placeholders (S1, S4).
2. **Model-invoked via the `Skill` tool**: Claude picks a skill autonomously when its `description` matches. Constrain with the `skills` option — `skills: ['pdf', 'docx']` enables only those (exact names, `plugin:skill` for plugins; setting `skills` auto-adds the `Skill` tool to `allowedTools`) (S2, S3, S7). Note S7: "passing 'Skill' in allowedTools is deprecated — use the `skills` option instead."

Related knobs: `disable-model-invocation: true` frontmatter makes a skill manual-only (`/name`); `context: fork` runs it in its own subagent (S1). The `skills` option "is a context filter, not a sandbox" (S2, S7). SKILL.md `allowed-tools` applies in the CLI only, **not** through the SDK — use the query's `allowedTools` there (S2).

For this app (one step = one skill): put the slash invocation in the turn's prompt, and optionally pass `skills: [name]` to pin availability.

## 3. Model listing and reasoning effort

### Model listing — an API exists

`Query.supportedModels(): Promise<ModelInfo[]>` — "Get the list of available models... including display names and descriptions" (S3, S7). Exact shape (S7):

```ts
type ModelInfo = {
  value: string;              // "Model identifier to use in API calls"
  resolvedModel?: string;     // canonical wire id an alias resolves to, e.g. 'sonnet' → 'claude-sonnet-5'
  displayName: string;
  description: string;
  supportsEffort?: boolean;
  supportedEffortLevels?: ('low' | 'medium' | 'high' | 'xhigh' | 'max')[];
  supportsAdaptiveThinking?: boolean;
  supportsFastMode?: boolean;
  supportsAutoMode?: boolean;
}
```

Maps almost 1:1 onto `ModelOption`: `model←value`, `displayName`, `description`, `supportedReasoningEfforts←supportedEffortLevels`. Gaps: no `defaultReasoningEffort` field (docs: "The default effort is `high` on every model that supports effort, except Opus 4.7, which defaults to `xhigh`", S6) and no `isDefault` flag (the `default` alias / init message `model` field tells you the session default, S6, S7). No CLI subcommand lists models; interactively it's the `/model` picker (S6). Aliases: `default`, `best`, `fable`, `opus`, `sonnet`, `haiku`, `opusplan` (S6); orgs can restrict via the `availableModels` setting (S6).

Per-invocation model: `Options.model` / `Options.fallbackModel` (S3), `claude --model <alias|name>` and `--fallback-model` (S5), `ANTHROPIC_MODEL` env (S6), mid-session `Query.setModel(model?)` (streaming input mode; `undefined`/`"default"` resets) (S3, S7).

### Reasoning-effort analogue

Claude Code's analogue of Codex `reasoningEffort` is the **effort level**, same vocabulary shape:

- Levels: `low | medium | high | xhigh | max` (`EffortLevel`, S7); availability is per-model — Fable 5/Opus 5/Sonnet 5/Opus 4.8/4.7 support all five, Opus 4.6/Sonnet 4.6 lack `xhigh`; unsupported levels silently fall back to the highest supported level at or below (S6).
- SDK per-invocation: `Options.effort?: EffortLevel` (S3, S7). CLI: `claude --effort <low|medium|high|xhigh|max|ultracode>` (S5; `ultracode` = `xhigh` + workflow orchestration, v2.1.203+, and is a Claude Code setting, not a model level, S6). Interactive: `/effort`; env: `CLAUDE_CODE_EFFORT_LEVEL` (S6).
- Extended-thinking budget is the older mechanism: `Options.thinking?: ThinkingConfig` where `ThinkingConfig = { type:'adaptive' } | { type:'enabled', budgetTokens?, display? } | { type:'disabled' }` (default `{ type:'adaptive' }` on supported models); `maxThinkingTokens` and `setMaxThinkingTokens()` are **deprecated** in favor of `thinking` (S3, S7).
- One-off deeper reasoning: the literal keyword `ultrathink` anywhere in a prompt requests deeper reasoning for that turn without changing the session effort ("think"/"think hard" are NOT keywords) (S6).

Since each orchestrator step is its own `query()` (or CLI run), per-step effort = pass `effort` in that call's options / `--effort` on that run.

## Bottom line for the Claude backend

- Skill list: `supportedCommands()` (+ init `skills` array) gives `{name, description, argumentHint}`; fill `path`/`scope`/`displayName` from the documented directory layout if the UI needs them, or drop them for the Claude backend.
- Skill invocation: prompt = `"/name args"`, optionally `skills: [name]`.
- Model list: `supportedModels()` → `ModelInfo` covers `ModelOption` except `defaultReasoningEffort` (hardcode `high` per S6) and `isDefault`.
- Effort: `Options.effort` / `--effort`, values `low|medium|high|xhigh|max`, per-model support in `ModelInfo.supportedEffortLevels`.

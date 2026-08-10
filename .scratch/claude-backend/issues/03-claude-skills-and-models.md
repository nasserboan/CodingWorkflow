# Claude skills discovery and model listing

Type: research
Status: resolved

## Question

The app's core object is the skill: Codex `skills/list` returns `{name, path, description, displayName, scope, enabled}` per cwd, and `model/list` returns models with supported reasoning efforts (see `listSkills`/`listModels` in `apps/server/src/codex-client.ts`).

On the Claude side:

- How are Agent Skills discovered and enumerated (`.claude/skills`, plugins, user vs project scope)? Does the Agent SDK or CLI expose a programmatic listing, or must the app scan the filesystem? What metadata does a SKILL.md carry that maps onto `SkillReference`?
- How is a specific skill invoked for a turn (Codex passes a `{type:"skill", name, path}` input item)?
- Is there any model-listing API, or must models be hardcoded? What is the Claude analogue of reasoning effort (thinking budget? effort levels?) and how is it set per invocation?

Primary sources only (Anthropic docs, SDK types).

## Answer

Full findings: [.scratch/claude-backend/research/claude-skills-and-models.md](../research/claude-skills-and-models.md)

- **Skill discovery**: Skills are `SKILL.md` files under `~/.claude/skills/` (user), `.claude/skills/` (project, plus parents up to repo root and lazily loaded nested dirs), `<plugin>/skills/`, and enterprise managed settings. The Agent SDK *does* expose a programmatic listing: `Query.supportedCommands(): Promise<SlashCommand[]>` (`{name, description, argumentHint, aliases?}`), `Query.reloadSkills()`, and the init system message's `skills: string[]` — no filesystem scan needed for name+description. `path`/`scope`/`displayName` are not in the listing and must be derived from the documented directory layout (frontmatter `name` is only a display label for user/project skills; the command comes from the directory name). `enabled` maps to the SDK `skills` option filter (`'all' | string[] | []`).
- **Invocation**: the Codex `{type:"skill", name, path}` equivalent is a slash command in the prompt string — `query({ prompt: "/skill-name args" })` or `claude -p "/skill-name args"` — optionally pinned with `skills: [name]`. Claude can also auto-invoke skills via the `Skill` tool based on `description`.
- **Models + effort**: `Query.supportedModels(): Promise<ModelInfo[]>` returns `{value, resolvedModel?, displayName, description, supportsEffort?, supportedEffortLevels?, ...}` — covers `ModelOption` except `defaultReasoningEffort` (docs: `high` everywhere except Opus 4.7 = `xhigh`) and `isDefault`. Reasoning-effort analogue is the effort level `low|medium|high|xhigh|max`, set per invocation via SDK `Options.effort` or CLI `--effort` (extended-thinking `thinking: ThinkingConfig` exists; `maxThinkingTokens` is deprecated).

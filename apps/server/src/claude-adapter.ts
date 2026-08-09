import { EventEmitter } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { query, type Query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { ModelOption, SkillReference } from "@coding-workflows/contracts";
import type { AgentClient, AgentTurnArgs, AgentTurnResult } from "./agent-client.js";

export function resolveClaudeBinary(override?: string): string | null {
  if (override) return existsSync(override) ? override : null;
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, "claude");
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function sanitizedEnv(): Record<string, string> {
  const env = { ...process.env } as Record<string, string>;
  // Billing must stay on the user's subscription login; an inherited API key
  // would silently switch the SDK to API-credit billing.
  delete env.ANTHROPIC_API_KEY;
  return env;
}

function frontmatterDisplayName(skillFile: string): string | undefined {
  try {
    const source = readFileSync(skillFile, "utf8");
    const frontmatter = /^---\n([\s\S]*?)\n---/.exec(source)?.[1];
    const name = frontmatter ? /^name:\s*(.+)$/m.exec(frontmatter)?.[1]?.trim() : undefined;
    return name || undefined;
  } catch {
    return undefined;
  }
}

async function* neverEndingPrompt(): AsyncGenerator<SDKUserMessage> {
  await new Promise(() => {});
}

export class ClaudeAgentClient extends EventEmitter implements AgentClient {
  readonly label = "Claude";

  constructor(private readonly binary: string | null) {
    super();
  }

  private requireBinary(): string {
    if (!this.binary) {
      throw new Error(
        "Claude Code CLI not found. Install Claude Code and log in, or set CODING_WORKFLOWS_CLAUDE_PATH to the claude binary.",
      );
    }
    return this.binary;
  }

  private async withSession<T>(cwd: string, callback: (session: Query) => Promise<T>): Promise<T> {
    const session = query({
      prompt: neverEndingPrompt(),
      options: {
        cwd,
        pathToClaudeCodeExecutable: this.requireBinary(),
        env: sanitizedEnv(),
        settingSources: ["user", "project"],
        permissionMode: "default",
      },
    });
    try {
      return await callback(session);
    } finally {
      session.close();
    }
  }

  async start() {}

  stop() {}

  async listSkills(cwd: string, _forceReload = false): Promise<SkillReference[]> {
    const commands = await this.withSession(cwd, (session) => session.supportedCommands());
    const roots = [
      { dir: join(cwd, ".claude", "skills"), scope: "project" },
      { dir: join(homedir(), ".claude", "skills"), scope: "user" },
    ];
    const skills: SkillReference[] = [];
    for (const command of commands) {
      const root = roots.find(({ dir }) => existsSync(join(dir, command.name, "SKILL.md")));
      // ponytail: commands without a resolvable SKILL.md (built-ins, plugins) are
      // dropped; add plugin roots from the init message if plugin skills matter.
      if (!root) continue;
      const path = join(root.dir, command.name, "SKILL.md");
      const displayName = frontmatterDisplayName(path);
      skills.push({
        name: command.name,
        path,
        description: command.description,
        ...(displayName ? { displayName } : {}),
        scope: root.scope,
        enabled: true,
      });
    }
    return skills;
  }

  async listModels(): Promise<ModelOption[]> {
    const models = await this.withSession(process.cwd(), (session) => session.supportedModels());
    return models.map((model) => ({
      model: model.value,
      displayName: model.displayName,
      description: model.description,
      supportedReasoningEfforts: model.supportedEffortLevels ?? [],
      // The SDK catalog has no per-model default; docs state effort defaults to "high".
      defaultReasoningEffort: "high",
      isDefault: model.value === "default",
    }));
  }

  private notSupported(): never {
    throw new Error(`Running workflows on ${this.label} is not supported yet`);
  }

  async startThread(_cwd: string): Promise<{ threadId: string }> {
    this.notSupported();
  }

  async startTurn(_args: AgentTurnArgs): Promise<{ turnId: string }> {
    this.notSupported();
  }

  async waitForTurn(_turnId: string): Promise<AgentTurnResult> {
    this.notSupported();
  }

  async interrupt(_threadId: string, _turnId: string): Promise<void> {
    this.notSupported();
  }

  async steer(_threadId: string, _turnId: string, _text: string): Promise<void> {
    this.notSupported();
  }
}

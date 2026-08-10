import { EventEmitter } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { query, type Options, type Query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { ModelOption, SkillReference } from "@coding-workflows/contracts";
import type { AgentClient, AgentTurnArgs, AgentTurnResult } from "./agent-client.js";
import { HANDOVER_OUTPUT_SCHEMA } from "./codex-client.js";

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

// Ending the stream after one message gives single-turn semantics (one node =
// one thread = one turn today); steer() feeds later messages via streamInput.
async function* singleMessage(text: string): AsyncGenerator<SDKUserMessage> {
  yield { type: "user", message: { role: "user", content: text }, parent_tool_use_id: null };
}

type ClaudeThread = { cwd: string };
type ClaudeTurn = { threadId: string; session: Query; completion: Promise<AgentTurnResult> };

type PermissionDecision =
  | { behavior: "allow"; updatedInput?: Record<string, unknown> }
  | { behavior: "deny"; message: string };

function attentionForTool(toolName: string, input: Record<string, unknown>, decisionReason: string | undefined) {
  if (toolName === "AskUserQuestion") {
    return { kind: "user_input" as const, title: "Claude needs input", detail: "Answer the questions to continue this step" };
  }
  if (["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(toolName)) {
    return { kind: "file_approval" as const, title: "File change approval", detail: String(input.file_path ?? "Claude wants to change files") };
  }
  if (toolName === "Bash" && !decisionReason) {
    return { kind: "command_approval" as const, title: "Command approval", detail: String(input.command ?? "Claude wants to run a command") };
  }
  // Bash with a decision reason (e.g. sandbox override) and any other tool are escalations.
  return { kind: "permissions" as const, title: "Permission request", detail: decisionReason ?? `Claude wants to use ${toolName}` };
}

function toPermissionDecision(kind: string, input: Record<string, unknown>, response: unknown): PermissionDecision {
  if (kind === "user_input") {
    const answer = (response ?? {}) as { answers?: Record<string, string>; response?: string };
    return {
      behavior: "allow",
      updatedInput: {
        questions: input.questions,
        answers: answer.answers ?? {},
        ...(answer.response ? { response: answer.response } : {}),
      },
    };
  }
  const decision = ((response ?? {}) as { decision?: string }).decision;
  if (decision === "accept" || decision === "acceptForSession") return { behavior: "allow" };
  return { behavior: "deny", message: "Declined in Coding Workflows" };
}

export class ClaudeAgentClient extends EventEmitter implements AgentClient {
  readonly label = "Claude";
  private readonly threads = new Map<string, ClaudeThread>();
  private readonly turns = new Map<string, ClaudeTurn>();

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

  stop() {
    for (const turn of this.turns.values()) turn.session.close();
    this.turns.clear();
    this.threads.clear();
  }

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

  async startThread(cwd: string): Promise<{ threadId: string }> {
    this.requireBinary();
    const threadId = crypto.randomUUID();
    this.threads.set(threadId, { cwd });
    return { threadId };
  }

  async startTurn(args: AgentTurnArgs): Promise<{ turnId: string }> {
    const thread = this.threads.get(args.threadId);
    if (!thread) throw new Error(`Unknown thread: ${args.threadId}`);
    const turnId = crypto.randomUUID();
    const threadId = args.threadId;
    const options: Options = {
      cwd: thread.cwd,
      pathToClaudeCodeExecutable: this.requireBinary(),
      env: sanitizedEnv(),
      settingSources: ["user", "project"],
      // Codex "on-request" parity: everything prompts, answered from the browser.
      permissionMode: "default",
      sandbox: { enabled: true },
      skills: [args.skill.name],
      outputFormat: { type: "json_schema", schema: HANDOVER_OUTPUT_SCHEMA as Record<string, unknown> },
      stderr: (data: string) => this.emit("stderr", data),
      canUseTool: (toolName, input, callbackOptions) =>
        new Promise<PermissionDecision>((resolve) => {
          const details = attentionForTool(toolName, input, callbackOptions.decisionReason);
          this.emit("attention", {
            requestId: callbackOptions.requestId,
            threadId,
            kind: details.kind,
            title: details.title,
            detail: details.detail,
            payload: {
              toolName,
              input,
              ...(callbackOptions.decisionReason ? { decisionReason: callbackOptions.decisionReason } : {}),
            },
            respond: (response: unknown) => resolve(toPermissionDecision(details.kind, input, response)),
            reject: (_code: number, message: string) => resolve({ behavior: "deny", message }),
          });
        }),
      onElicitation: (request) =>
        new Promise((resolve) => {
          this.emit("attention", {
            requestId: request.elicitationId ?? crypto.randomUUID(),
            threadId,
            kind: "elicitation",
            title: "Connector needs input",
            detail: request.message,
            payload: { elicitation: request },
            respond: (response: unknown) =>
              resolve((response ?? { action: "decline" }) as Awaited<ReturnType<NonNullable<Options["onElicitation"]>>>),
            reject: () => resolve({ action: "decline" } as Awaited<ReturnType<NonNullable<Options["onElicitation"]>>>),
          });
        }),
    };
    if (args.model) options.model = args.model;
    if (args.effort) options.effort = args.effort as NonNullable<Options["effort"]>;
    const session = query({
      prompt: singleMessage(`/${args.skill.name} ${args.prompt}`),
      options,
    });
    this.turns.set(turnId, { threadId: args.threadId, session, completion: this.consumeTurn(args.threadId, session) });
    return { turnId };
  }

  private async consumeTurn(threadId: string, session: Query): Promise<AgentTurnResult> {
    try {
      for await (const message of session) {
        if (message.type === "assistant") {
          for (const block of message.message.content) {
            if (block.type === "text" && block.text) {
              this.emit("activity", { threadId, kind: "output", text: block.text });
            } else if (block.type === "tool_use" && block.name === "Bash") {
              const command = (block.input as { command?: string }).command;
              if (command) this.emit("activity", { threadId, kind: "command", text: command });
            }
          }
        } else if (message.type === "user") {
          const content = message.message.content;
          if (!Array.isArray(content)) continue;
          for (const block of content) {
            if (block.type !== "tool_result") continue;
            const text =
              typeof block.content === "string"
                ? block.content
                : (block.content ?? [])
                    .map((part) => (part.type === "text" ? part.text : ""))
                    .filter(Boolean)
                    .join("\n");
            if (text) this.emit("activity", { threadId, kind: "output", text });
          }
        } else if (message.type === "result") {
          if (message.subtype !== "success") return { status: "failed", error: `Claude turn ended as ${message.subtype}` };
          if (message.structured_output === undefined) {
            return { status: "failed", error: "Claude completed without a structured handover" };
          }
          return { status: "completed", structuredOutput: message.structured_output };
        }
      }
      return { status: "failed", error: "Claude session ended without a result" };
    } catch (error) {
      return { status: "failed", error: error instanceof Error ? error.message : String(error) };
    }
  }

  private requireTurn(turnId: string): ClaudeTurn {
    const turn = this.turns.get(turnId);
    if (!turn) throw new Error(`Unknown turn: ${turnId}`);
    return turn;
  }

  async waitForTurn(turnId: string): Promise<AgentTurnResult> {
    const turn = this.requireTurn(turnId);
    try {
      return await turn.completion;
    } finally {
      turn.session.close();
      this.turns.delete(turnId);
      this.threads.delete(turn.threadId);
    }
  }

  async interrupt(_threadId: string, turnId: string): Promise<void> {
    await this.requireTurn(turnId).session.interrupt();
  }

  // Best-effort by design: the message is written into the session's open
  // input stream (stdin stays open until the first result), and the CLI
  // queues it — there is no same-turn delivery guarantee.
  async steer(_threadId: string, turnId: string, text: string): Promise<void> {
    await this.requireTurn(turnId).session.streamInput(singleMessage(text));
  }
}

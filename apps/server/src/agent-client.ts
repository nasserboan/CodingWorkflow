import type { AttentionKind, ModelOption, SkillReference } from "@coding-workflows/contracts";

export type AgentActivityEvent = {
  threadId: string | null;
  kind: "command" | "output" | "error";
  text: string;
};

export type AgentAttentionEvent = {
  requestId: string | number;
  threadId: string | null;
  kind: AttentionKind;
  title: string;
  detail: string;
  payload: unknown;
  respond: (result: unknown) => void;
  reject: (code: number, message: string) => void;
};

export type AgentTurnArgs = {
  threadId: string;
  cwd: string;
  skill: SkillReference;
  prompt: string;
  model?: string;
  effort?: string;
};

export type AgentTurnResult = {
  status: string;
  structuredOutput?: unknown;
  error?: string;
};

export type AgentClientEvents = {
  activity: (event: AgentActivityEvent) => void;
  attention: (event: AgentAttentionEvent) => void;
  skillsChanged: () => void;
  stderr: (text: string) => void;
  exit: (error: Error) => void;
};

export interface AgentClient {
  /** Human-facing backend name ("Codex", "Claude") for UI strings. */
  readonly label: string;
  start(): Promise<void>;
  stop(): void;
  listSkills(cwd: string, forceReload?: boolean): Promise<SkillReference[]>;
  listModels(): Promise<ModelOption[]>;
  startThread(cwd: string): Promise<{ threadId: string }>;
  startTurn(args: AgentTurnArgs): Promise<{ turnId: string }>;
  waitForTurn(turnId: string): Promise<AgentTurnResult>;
  interrupt(threadId: string, turnId: string): Promise<unknown>;
  steer(threadId: string, turnId: string, text: string): Promise<unknown>;
  on<K extends keyof AgentClientEvents>(event: K, listener: AgentClientEvents[K]): this;
}

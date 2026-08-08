import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { createInterface } from "node:readline";
import type { ModelOption, SkillReference } from "@coding-workflows/contracts";
import type { ServerNotification } from "../../../packages/contracts/src/generated/ServerNotification.js";
import type { ServerRequest } from "../../../packages/contracts/src/generated/ServerRequest.js";
import type { SkillsListResponse } from "../../../packages/contracts/src/generated/v2/SkillsListResponse.js";
import type { ThreadStartParams } from "../../../packages/contracts/src/generated/v2/ThreadStartParams.js";
import type { ThreadStartResponse } from "../../../packages/contracts/src/generated/v2/ThreadStartResponse.js";
import type { TurnCompletedNotification } from "../../../packages/contracts/src/generated/v2/TurnCompletedNotification.js";
import type { TurnStartParams } from "../../../packages/contracts/src/generated/v2/TurnStartParams.js";
import type { TurnStartResponse } from "../../../packages/contracts/src/generated/v2/TurnStartResponse.js";
import type { JsonValue } from "../../../packages/contracts/src/generated/serde_json/JsonValue.js";
import type { ModelListResponse } from "../../../packages/contracts/src/generated/v2/ModelListResponse.js";

type RequestId = string | number;
type JsonRpcResponse = { id: RequestId; result?: unknown; error?: { code: number; message: string } };
type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void };

export type CodexServerRequest = ServerRequest;
export type CodexNotification = ServerNotification;

export const HANDOVER_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    decisions: { type: "array", items: { type: "string" } },
    artifacts: {
      type: "array",
      items: {
        type: "object",
        properties: { path: { type: "string" }, description: { type: "string" } },
        required: ["path", "description"],
        additionalProperties: false,
      },
    },
    changedFiles: {
      type: "array",
      items: {
        type: "object",
        properties: {
          path: { type: "string" },
          change: { type: "string", enum: ["added", "modified", "deleted"] },
        },
        required: ["path", "change"],
        additionalProperties: false,
      },
    },
    validations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          command: { type: ["string", "null"] },
          result: { type: "string", enum: ["passed", "failed", "not_run"] },
          summary: { type: "string" },
        },
        required: ["command", "result", "summary"],
        additionalProperties: false,
      },
    },
    risks: { type: "array", items: { type: "string" } },
    nextPrompt: { type: "string" },
  },
  required: ["summary", "decisions", "artifacts", "changedFiles", "validations", "risks", "nextPrompt"],
  additionalProperties: false,
} as unknown as JsonValue;

export class CodexClient extends EventEmitter {
  private process: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private readonly pending = new Map<RequestId, Pending>();
  private readonly turnWaiters = new Map<
    string,
    { resolve: (value: TurnCompletedNotification) => void; reject: (error: Error) => void }
  >();
  private starting: Promise<void> | null = null;

  constructor(
    private readonly command = "codex",
    private readonly commandArgs = ["app-server", "--listen", "stdio://"],
  ) {
    super();
  }

  async start() {
    if (this.process) return;
    if (this.starting) return this.starting;
    this.starting = this.spawnAndInitialize();
    try {
      await this.starting;
    } finally {
      this.starting = null;
    }
  }

  private async spawnAndInitialize() {
    const child = spawn(this.command, this.commandArgs, {
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });
    this.process = child;
    child.stderr.on("data", (chunk) => this.emit("stderr", String(chunk)));
    child.once("exit", (code, signal) => this.handleExit(code, signal));
    const lines = createInterface({ input: child.stdout });
    lines.on("line", (line) => this.handleLine(line));

    await this.request("initialize", {
      clientInfo: {
        name: "coding_workflows",
        title: "Coding Workflows",
        version: "0.1.0",
      },
      capabilities: {
        experimentalApi: true,
        requestAttestation: false,
        mcpServerOpenaiFormElicitation: true,
        optOutNotificationMethods: null,
      },
    });
    this.notify("initialized", {});
  }

  private handleExit(code: number | null, signal: NodeJS.Signals | null) {
    const error = new Error(`Codex App Server exited (${code ?? signal ?? "unknown"})`);
    this.process = null;
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
    for (const waiter of this.turnWaiters.values()) waiter.reject(error);
    this.turnWaiters.clear();
    this.emit("exit", error);
  }

  private handleLine(line: string) {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      this.emit("stderr", `Invalid app-server JSON: ${line}`);
      return;
    }
    if (!message || typeof message !== "object") return;
    const record = message as Record<string, unknown>;

    if ("id" in record && ("result" in record || "error" in record) && !("method" in record)) {
      const response = record as JsonRpcResponse;
      const pending = this.pending.get(response.id);
      if (!pending) return;
      this.pending.delete(response.id);
      if (response.error) pending.reject(new Error(response.error.message));
      else pending.resolve(response.result);
      return;
    }

    if ("method" in record && "id" in record) {
      this.emit("request", message as ServerRequest);
      return;
    }

    if ("method" in record) {
      const notification = message as ServerNotification;
      if (notification.method === "turn/completed") {
        const waiter = this.turnWaiters.get(notification.params.turn.id);
        if (waiter) {
          this.turnWaiters.delete(notification.params.turn.id);
          waiter.resolve(notification.params);
        }
      }
      this.emit("notification", notification);
    }
  }

  private send(message: unknown) {
    if (!this.process) throw new Error("Codex App Server is not running");
    this.process.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private notify(method: string, params: unknown) {
    this.send({ method, params });
  }

  async request<T>(method: string, params: unknown): Promise<T> {
    if (!this.process && method !== "initialize") await this.start();
    const id = this.nextId++;
    const promise = new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
      });
    });
    this.send({ method, id, params });
    return promise;
  }

  respond(id: RequestId, result: unknown) {
    this.send({ id, result });
  }

  respondError(id: RequestId, code: number, message: string) {
    this.send({ id, error: { code, message } });
  }

  async listSkills(cwd: string, forceReload = false): Promise<SkillReference[]> {
    const response = await this.request<SkillsListResponse>("skills/list", {
      cwds: [cwd],
      forceReload,
    });
    const entry = response.data.find((item) => item.cwd === cwd) ?? response.data[0];
    return (entry?.skills ?? []).map((skill) => ({
      name: skill.name,
      path: String(skill.path),
      description: skill.description,
      ...(skill.interface?.displayName ? { displayName: skill.interface.displayName } : {}),
      scope: skill.scope,
      enabled: skill.enabled,
    }));
  }

  async listModels(): Promise<ModelOption[]> {
    const response = await this.request<ModelListResponse>("model/list", { limit: 100 });
    return response.data.map((model) => ({
      model: model.model,
      displayName: model.displayName,
      description: model.description,
      supportedReasoningEfforts: model.supportedReasoningEfforts.map((option) => option.reasoningEffort),
      defaultReasoningEffort: model.defaultReasoningEffort,
      isDefault: model.isDefault,
    }));
  }

  async startThread(cwd: string) {
    const params: ThreadStartParams = {
      cwd,
      approvalPolicy: "on-request",
      approvalsReviewer: "user",
      sandbox: "workspace-write",
      serviceName: "coding_workflows",
    };
    return this.request<ThreadStartResponse>("thread/start", params);
  }

  async startTurn(args: {
    threadId: string;
    cwd: string;
    skill: SkillReference;
    prompt: string;
    model?: string;
    effort?: string;
  }) {
    const params: TurnStartParams = {
      threadId: args.threadId,
      cwd: args.cwd,
      approvalPolicy: "on-request",
      approvalsReviewer: "user",
      ...(args.model ? { model: args.model } : {}),
      ...(args.effort ? { effort: args.effort } : {}),
      input: [
        { type: "text", text: args.prompt, text_elements: [] },
        { type: "skill", name: args.skill.name, path: args.skill.path },
      ],
      outputSchema: HANDOVER_OUTPUT_SCHEMA,
    };
    const response = await this.request<TurnStartResponse>("turn/start", params);
    return response.turn;
  }

  waitForTurn(turnId: string) {
    return new Promise<TurnCompletedNotification>((resolve, reject) => {
      this.turnWaiters.set(turnId, { resolve, reject });
    });
  }

  interrupt(threadId: string, turnId: string) {
    return this.request("turn/interrupt", { threadId, turnId });
  }

  steer(threadId: string, turnId: string, text: string) {
    return this.request("turn/steer", {
      threadId,
      expectedTurnId: turnId,
      input: [{ type: "text", text, text_elements: [] }],
    });
  }

  stop() {
    this.process?.kill("SIGTERM");
    this.process = null;
  }
}

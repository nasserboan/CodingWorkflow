import { EventEmitter } from "node:events";
import type { ModelOption, SkillReference } from "@coding-workflows/contracts";
import type { AgentClient, AgentTurnArgs, AgentTurnResult } from "./agent-client.js";
import { CodexClient, type CodexNotification, type CodexServerRequest } from "./codex-client.js";

function detailForRequest(request: CodexServerRequest) {
  const payload = request.params as Record<string, unknown>;
  switch (request.method) {
    case "item/commandExecution/requestApproval":
      return { kind: "command_approval" as const, title: "Command approval", detail: String(payload.command ?? payload.reason ?? "Codex wants to run a command") };
    case "item/fileChange/requestApproval":
      return { kind: "file_approval" as const, title: "File change approval", detail: String(payload.reason ?? "Codex wants to change files") };
    case "item/permissions/requestApproval":
      return { kind: "permissions" as const, title: "Permission request", detail: String(payload.reason ?? "Codex needs additional access") };
    case "item/tool/requestUserInput":
      return { kind: "user_input" as const, title: "Codex needs input", detail: "Answer the questions to continue this step" };
    case "mcpServer/elicitation/request":
      return { kind: "elicitation" as const, title: "Connector needs input", detail: String(payload.message ?? "Provide the requested information") };
    default:
      return { kind: "user_input" as const, title: "Codex needs attention", detail: request.method };
  }
}

export class CodexAgentClient extends EventEmitter implements AgentClient {
  readonly label = "Codex";
  private readonly finalMessages = new Map<string, string>();

  constructor(private readonly codex = new CodexClient()) {
    super();
    codex.on("notification", (event: CodexNotification) => this.onNotification(event));
    codex.on("request", (request: CodexServerRequest) => this.onRequest(request));
    codex.on("stderr", (text: string) => this.emit("stderr", text));
    codex.on("exit", (error: Error) => this.emit("exit", error));
  }

  start() {
    return this.codex.start();
  }

  stop() {
    this.codex.stop();
  }

  listSkills(cwd: string, forceReload = false): Promise<SkillReference[]> {
    return this.codex.listSkills(cwd, forceReload);
  }

  listModels(): Promise<ModelOption[]> {
    return this.codex.listModels();
  }

  async startThread(cwd: string) {
    const response = await this.codex.startThread(cwd);
    return { threadId: response.thread.id };
  }

  async startTurn(args: AgentTurnArgs) {
    const turn = await this.codex.startTurn(args);
    return { turnId: turn.id };
  }

  async waitForTurn(turnId: string): Promise<AgentTurnResult> {
    const completed = await this.codex.waitForTurn(turnId);
    if (completed.turn.status !== "completed") {
      return {
        status: completed.turn.status,
        error: completed.turn.error?.message ?? `Codex turn ended as ${completed.turn.status}`,
      };
    }
    const finalText =
      [...completed.turn.items].reverse().find((item) => item.type === "agentMessage")?.text ??
      this.finalMessages.get(turnId) ??
      "";
    this.finalMessages.delete(turnId);
    try {
      return { status: "completed", structuredOutput: JSON.parse(finalText) };
    } catch {
      return { status: "failed", error: "Codex completed without a valid structured handover" };
    }
  }

  interrupt(threadId: string, turnId: string) {
    return this.codex.interrupt(threadId, turnId);
  }

  steer(threadId: string, turnId: string, text: string) {
    return this.codex.steer(threadId, turnId, text);
  }

  private onNotification(notification: CodexNotification) {
    if (notification.method === "skills/changed") {
      this.emit("skillsChanged");
      return;
    }
    const params = notification.params as Record<string, unknown>;
    const threadId = typeof params.threadId === "string" ? params.threadId : null;

    if (notification.method === "item/agentMessage/delta") {
      this.emit("activity", { threadId, kind: "output", text: notification.params.delta });
    } else if (notification.method === "item/commandExecution/outputDelta") {
      this.emit("activity", { threadId, kind: "output", text: notification.params.delta });
    } else if (notification.method === "item/started" && notification.params.item.type === "commandExecution") {
      this.emit("activity", { threadId, kind: "command", text: notification.params.item.command });
    } else if (notification.method === "item/completed" && notification.params.item.type === "agentMessage") {
      this.finalMessages.set(notification.params.turnId, notification.params.item.text);
    } else if (notification.method === "turn/completed") {
      // Deferred so a pending waitForTurn (resolved just before this notification) reads the
      // fallback text first; without this, turns nobody awaits leak entries forever.
      const turnId = notification.params.turn.id;
      queueMicrotask(() => this.finalMessages.delete(turnId));
    } else if (notification.method === "error") {
      this.emit("activity", { threadId, kind: "error", text: notification.params.error.message });
    }
  }

  private onRequest(request: CodexServerRequest) {
    const payload = request.params as Record<string, unknown>;
    const threadId = typeof payload.threadId === "string" ? payload.threadId : null;
    const details = detailForRequest(request);
    this.emit("attention", {
      requestId: request.id,
      threadId,
      kind: details.kind,
      title: details.title,
      detail: details.detail,
      payload: { method: request.method, params: request.params },
      respond: (result: unknown) => this.codex.respond(request.id, result),
      reject: (code: number, message: string) => this.codex.respondError(request.id, code, message),
    });
  }
}

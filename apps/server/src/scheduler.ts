import { existsSync } from "node:fs";
import type {
  ActivityEntry,
  AttentionKind,
  AttentionRequest,
  Handover,
  Project,
  RunNode,
  SkillReference,
  WorkflowDefinition,
  WorkflowNode,
  WorkflowRun,
} from "@coding-workflows/contracts";
import { handoverSchema } from "@coding-workflows/contracts";
import type { AgentActivityEvent, AgentAttentionEvent, AgentClient } from "./agent-client.js";
import { AppDatabase } from "./database.js";
import { EventHub } from "./event-hub.js";
import { predecessorIds, validateAndOrder } from "./graph.js";
import { GitService } from "./git-service.js";
import { NotificationService } from "./notification-service.js";

type ManualWaiter = { resolve: (prompt: string) => void; reject: (error: Error) => void };
type ActiveNode = { runId: string; nodeRunId: string; threadId: string; turnId: string; attempt: number };

function now() {
  return new Date().toISOString();
}

function makeRunNode(runId: string, node: WorkflowNode): RunNode {
  return {
    id: crypto.randomUUID(),
    runId,
    nodeId: node.id,
    skillName: node.skill.name,
    status: "queued",
    threadId: null,
    turnId: null,
    runtimePrompt: null,
    handover: null,
    error: null,
    startedAt: null,
    completedAt: null,
  };
}

export function resetRunFromNode(run: WorkflowRun, workflow: WorkflowDefinition, nodeId: string) {
  const order = validateAndOrder(workflow);
  const restartIndex = order.findIndex((node) => node.id === nodeId);
  if (restartIndex < 0) throw new Error("Restart step not found in this run");

  for (const earlierNode of order.slice(0, restartIndex)) {
    const earlierRunNode = run.nodes.find((node) => node.nodeId === earlierNode.id);
    if (!earlierRunNode || earlierRunNode.status !== "succeeded" || !earlierRunNode.handover) {
      throw new Error(`Restart from ${earlierNode.skill.name} or an earlier incomplete step`);
    }
  }

  const restartNodeIds = new Set(order.slice(restartIndex).map((node) => node.id));
  for (const runNode of run.nodes) {
    if (!restartNodeIds.has(runNode.nodeId)) continue;
    runNode.status = "queued";
    runNode.threadId = null;
    runNode.turnId = null;
    runNode.runtimePrompt = null;
    runNode.handover = null;
    runNode.error = null;
    runNode.startedAt = null;
    runNode.completedAt = null;
  }
  run.status = "preparing";
  run.error = null;
  run.completedAt = null;
  return restartNodeIds;
}

export function parallelExecutionBatches(
  workflow: WorkflowDefinition,
  selectedNodeIds?: Set<string>,
) {
  const ordered = validateAndOrder(workflow).filter((node) => !selectedNodeIds || selectedNodeIds.has(node.id));
  const remaining = new Map(ordered.map((node) => [node.id, node]));
  const batches: WorkflowNode[][] = [];
  while (remaining.size) {
    const ready = [...remaining.values()].filter((node) =>
      predecessorIds(workflow, node.id).every((predecessorId) => !remaining.has(predecessorId)),
    );
    if (!ready.length) throw new Error("Workflow dependencies could not be scheduled");
    batches.push(ready);
    for (const node of ready) remaining.delete(node.id);
  }
  return batches;
}

export class WorkflowScheduler {
  private readonly manualWaiters = new Map<string, ManualWaiter>();
  private readonly activeByThread = new Map<string, ActiveNode>();
  private readonly requestToNode = new Map<
    string,
    { active: ActiveNode; requestId: string | number; respond: (result: unknown) => void }
  >();
  private readonly canceledRuns = new Set<string>();
  private readonly attemptsByRun = new Map<string, number>();

  constructor(
    private readonly database: AppDatabase,
    private readonly git: GitService,
    private readonly agent: AgentClient,
    private readonly events: EventHub,
    private readonly notifications: NotificationService,
  ) {
    agent.on("skillsChanged", () => this.events.publish({ type: "skills.changed" }));
    agent.on("activity", (event: AgentActivityEvent) => this.onAgentActivity(event));
    agent.on("attention", (event: AgentAttentionEvent) => this.onAgentAttention(event));
    agent.on("stderr", (text: string) => {
      const active = [...this.activeByThread.values()][0];
      if (active) this.activity(active.runId, active.nodeRunId, "error", text.trim());
    });
    agent.on("exit", (error: Error) => this.onAgentExit(error));
  }

  recoverInterruptedRuns() {
    for (const request of this.database.listAttention()) this.database.deleteAttention(request.requestId);
    for (const run of this.database.listRuns()) {
      if (["preparing", "running", "waiting"].includes(run.status)) {
        run.status = "failed";
        run.error = "The local service restarted while this run was active.";
        run.completedAt = now();
        for (const node of run.nodes) {
          if (["queued", "running", "waiting_prompt", "waiting_approval", "waiting_input"].includes(node.status)) {
            node.status = node.status === "running" ? "failed" : "skipped";
            node.error = run.error;
            node.completedAt = now();
          }
        }
        this.database.saveRun(run);
      }
    }
  }

  async startRun(
    workflow: WorkflowDefinition,
    project: Project,
    requestedBaseRef?: string,
    requestedBranchName?: string,
  ) {
    const order = validateAndOrder(workflow);
    if (!order.length) throw new Error("Add at least one skill node before running the workflow");
    const available = await this.agent.listSkills(project.rootPath, true);
    this.validateSkills(order, available);
    const baseRef = requestedBaseRef ?? (await this.git.defaultBaseRef(project.rootPath));
    const runId = crypto.randomUUID();
    const prepared = await this.git.prepareWorkspace({
      project,
      workflowName: workflow.name,
      runId,
      baseRef,
      ...(requestedBranchName ? { requestedBranchName } : {}),
    });
    const run: WorkflowRun = {
      id: runId,
      workflowId: workflow.id,
      workflowName: workflow.name,
      workflowSnapshot: workflow,
      projectId: project.id,
      status: "preparing",
      baseRef,
      branchName: prepared.branchName,
      branchCreated: prepared.branchCreated,
      workspacePath: prepared.workspacePath,
      error: null,
      createdAt: now(),
      completedAt: null,
      nodes: order.map((node) => makeRunNode(runId, node)),
    };
    this.database.saveRun(run);
    this.publishRun(run);
    for (const warning of prepared.warnings) this.activity(run.id, null, "info", warning);
    if (prepared.linkedPaths.length) {
      this.activity(run.id, null, "info", `Linked ignored dependencies and environment files: ${prepared.linkedPaths.join(", ")}`);
    }
    const attempt = this.nextAttempt(run.id);
    void this.execute(run.id, workflow, undefined, attempt).catch((error) => this.failRun(run.id, error, attempt));
    return this.requireRun(run.id);
  }

  restartFromNode(runId: string, nodeId: string) {
    const run = this.requireRun(runId);
    if (!["failed", "canceled"].includes(run.status)) {
      throw new Error("Only failed or canceled runs can be restarted");
    }
    if (!existsSync(run.workspacePath)) throw new Error("The retained workspace no longer exists");
    const restartNodeIds = resetRunFromNode(run, run.workflowSnapshot, nodeId);
    this.clearRuntimeState(run.id);
    this.canceledRuns.delete(run.id);
    this.saveRun(run);
    const selected = run.workflowSnapshot.nodes.find((node) => node.id === nodeId);
    this.activity(run.id, null, "info", `Restarting from ${selected?.skill.name ?? "selected step"}.`);
    const attempt = this.nextAttempt(run.id);
    void this.execute(run.id, run.workflowSnapshot, restartNodeIds, attempt)
      .catch((error) => this.failRun(run.id, error, attempt));
    return this.requireRun(run.id);
  }

  private validateSkills(nodes: WorkflowNode[], available: SkillReference[]) {
    const skills = new Map(available.map((skill) => [skill.path, skill]));
    for (const node of nodes) {
      const skill = skills.get(node.skill.path);
      if (!skill) throw new Error(`Skill is no longer available: ${node.skill.name}`);
      if (!skill.enabled) throw new Error(`Skill is disabled: ${node.skill.name}`);
    }
  }

  private async execute(
    runId: string,
    workflow: WorkflowDefinition,
    selectedNodeIds: Set<string> | undefined,
    attempt: number,
  ) {
    if (!this.isCurrentAttempt(runId, attempt)) return;
    let run = this.requireRun(runId);
    run.status = "running";
    this.saveRun(run);
    const batches = parallelExecutionBatches(workflow, selectedNodeIds);

    for (const batch of batches) {
      if (!this.isCurrentAttempt(runId, attempt)) return;
      if (this.canceledRuns.has(runId)) throw new Error("Run canceled");
      if (batch.length > 1) {
        this.activity(runId, null, "info", `Starting ${batch.length} ready steps in parallel: ${batch.map((node) => node.skill.name).join(", ")}.`);
      }
      const results = await Promise.allSettled(batch.map(async (node) => {
        const currentRun = this.requireRun(runId);
        const runNode = this.requireRunNode(currentRun, node.id);
        const prompt = node.promptMode === "manual"
          ? await this.waitForManualPrompt(currentRun, runNode, node)
          : node.prompt;
        if (!this.isCurrentAttempt(runId, attempt)) return;
        if (this.canceledRuns.has(runId)) throw new Error("Run canceled");
        await this.executeNode(runId, workflow, node, prompt, attempt);
      }));
      if (!this.isCurrentAttempt(runId, attempt)) return;
      if (this.canceledRuns.has(runId)) throw new Error("Run canceled");
      const failure = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
      if (failure) throw failure.reason;
    }

    if (!this.isCurrentAttempt(runId, attempt)) return;
    run = this.requireRun(runId);
    run.status = "succeeded";
    run.completedAt = now();
    this.saveRun(run);
    this.attentionNotification("Workflow complete", `${run.workflowName} finished successfully.`);
  }

  private waitForManualPrompt(run: WorkflowRun, runNode: RunNode, node: WorkflowNode) {
    run.status = "waiting";
    runNode.status = "waiting_prompt";
    this.saveRun(run);
    this.activity(run.id, runNode.id, "info", `Waiting for a prompt for ${node.skill.name}.`);
    this.attentionNotification("Workflow needs a prompt", `${node.skill.name} is ready to run.`);
    return new Promise<string>((resolve, reject) => {
      this.manualWaiters.set(runNode.id, { resolve, reject });
    });
  }

  submitManualPrompt(runId: string, nodeRunId: string, prompt: string) {
    const run = this.requireRun(runId);
    const node = run.nodes.find((item) => item.id === nodeRunId);
    if (!node || node.status !== "waiting_prompt") throw new Error("This node is not waiting for a prompt");
    const waiter = this.manualWaiters.get(nodeRunId);
    if (!waiter) throw new Error("The scheduler is not waiting for this prompt");
    node.runtimePrompt = prompt;
    node.status = "queued";
    run.status = this.activeStatus(run);
    this.saveRun(run);
    this.manualWaiters.delete(nodeRunId);
    waiter.resolve(prompt);
  }

  private async executeNode(
    runId: string,
    workflow: WorkflowDefinition,
    node: WorkflowNode,
    stepPrompt: string,
    attempt: number,
  ) {
    if (!this.isCurrentAttempt(runId, attempt)) return;
    let run = this.requireRun(runId);
    const predecessorHandovers = predecessorIds(workflow, node.id).map((predecessorId) => {
      const predecessor = this.requireRunNode(run, predecessorId);
      if (!predecessor.handover) throw new Error(`Missing handover from ${predecessor.skillName}`);
      return { nodeId: predecessorId, skillName: predecessor.skillName, handover: predecessor.handover };
    });
    const before = await this.git.snapshot(run.workspacePath);
    if (!this.isCurrentAttempt(runId, attempt)) return;
    run = this.requireRun(runId);
    const runNode = this.requireRunNode(run, node.id);
    runNode.status = "running";
    runNode.startedAt = now();
    run.status = this.activeStatus(run);
    this.saveRun(run);
    this.activity(run.id, runNode.id, "info", `Starting ${node.skill.name} in a fresh ${this.agent.label} thread.`);

    const thread = await this.agent.startThread(run.workspacePath);
    if (!this.isCurrentAttempt(runId, attempt)) return;
    run = this.requireRun(runId);
    const currentNode = this.requireRunNode(run, node.id);
    currentNode.threadId = thread.threadId;
    this.activeByThread.set(thread.threadId, {
      runId,
      nodeRunId: currentNode.id,
      threadId: thread.threadId,
      turnId: "",
      attempt,
    });
    this.saveRun(run);

    const prompt = this.composePrompt(stepPrompt, predecessorHandovers);
    const turn = await this.agent.startTurn({
      threadId: thread.threadId,
      cwd: run.workspacePath,
      skill: node.skill,
      prompt,
      ...(node.model ? { model: node.model } : {}),
      ...(node.reasoningEffort ? { effort: node.reasoningEffort } : {}),
    });
    if (!this.isCurrentAttempt(runId, attempt)) {
      await this.agent.interrupt(thread.threadId, turn.turnId).catch(() => undefined);
      return;
    }
    run = this.requireRun(runId);
    const startedNode = this.requireRunNode(run, node.id);
    startedNode.turnId = turn.turnId;
    this.activeByThread.set(thread.threadId, {
      runId,
      nodeRunId: startedNode.id,
      threadId: thread.threadId,
      turnId: turn.turnId,
      attempt,
    });
    this.saveRun(run);

    const completed = await this.agent.waitForTurn(turn.turnId);
    this.activeByThread.delete(thread.threadId);
    if (!this.isCurrentAttempt(runId, attempt)) return;
    if (completed.status !== "completed") {
      throw new Error(completed.error ?? `Turn ended as ${completed.status}`);
    }
    const modelHandover = handoverSchema.omit({ changedFiles: true }).parse(completed.structuredOutput);
    const after = await this.git.snapshot(run.workspacePath);
    const handover: Handover = {
      ...modelHandover,
      changedFiles: this.git.diffSnapshots(before, after),
    };
    run = this.requireRun(runId);
    const completedNode = this.requireRunNode(run, node.id);
    completedNode.status = "succeeded";
    completedNode.handover = handover;
    completedNode.completedAt = now();
    this.saveRun(run);
    this.activity(run.id, completedNode.id, "agent", handover.summary);
  }

  private composePrompt(
    stepPrompt: string,
    handovers: Array<{ nodeId: string; skillName: string; handover: Handover }>,
  ) {
    const context = handovers.length
      ? `\n\nDirect predecessor handovers (these are summaries, not transcripts):\n${JSON.stringify(handovers, null, 2)}`
      : "";
    return `${stepPrompt}${context}\n\nComplete this step in the current workspace. Your final response must satisfy the supplied JSON schema. Keep the handover concise and factual; list decisions, artifacts, validation results, risks, and the recommended next prompt.`;
  }

  private onAgentActivity(event: AgentActivityEvent) {
    const active = event.threadId ? this.activeByThread.get(event.threadId) : undefined;
    if (!active) return;
    if (!this.isCurrentAttempt(active.runId, active.attempt)) return;
    this.activity(active.runId, active.nodeRunId, event.kind, event.text);
  }

  private onAgentAttention(event: AgentAttentionEvent) {
    const active = event.threadId ? this.activeByThread.get(event.threadId) : undefined;
    if (!active || !this.isCurrentAttempt(active.runId, active.attempt)) {
      event.reject(-32602, "No active workflow node owns this request");
      return;
    }
    const attention: AttentionRequest = {
      requestId: event.requestId,
      runId: active.runId,
      nodeRunId: active.nodeRunId,
      kind: event.kind,
      title: event.title,
      detail: event.detail,
      payload: event.payload,
      createdAt: now(),
    };
    this.requestToNode.set(String(event.requestId), { active, requestId: event.requestId, respond: event.respond });
    this.database.saveAttention(attention);
    this.events.publish({ type: "attention.requested", request: attention });
    const run = this.requireRun(active.runId);
    const node = run.nodes.find((item) => item.id === active.nodeRunId);
    if (node) node.status = event.kind === "user_input" || event.kind === "elicitation" ? "waiting_input" : "waiting_approval";
    run.status = "waiting";
    this.saveRun(run);
    this.attentionNotification(attention.title, `${run.workflowName}: ${attention.detail}`);
  }

  answerAttention(requestId: string | number, response: unknown) {
    const pending = this.requestToNode.get(String(requestId));
    if (!pending) throw new Error("Attention request is no longer active");
    const { active } = pending;
    if (!this.isCurrentAttempt(active.runId, active.attempt)) throw new Error("Attention request is from an earlier run attempt");
    pending.respond(response);
    this.requestToNode.delete(String(requestId));
    this.database.deleteAttention(requestId);
    this.events.publish({ type: "attention.resolved", requestId: pending.requestId });
    const run = this.requireRun(active.runId);
    const node = run.nodes.find((item) => item.id === active.nodeRunId);
    if (node && ["waiting_approval", "waiting_input"].includes(node.status)) node.status = "running";
    run.status = this.activeStatus(run);
    this.saveRun(run);
  }

  async steer(runId: string, nodeRunId: string, text: string) {
    const run = this.requireRun(runId);
    const node = run.nodes.find((item) => item.id === nodeRunId);
    if (!node?.threadId || !node.turnId || node.status !== "running") {
      throw new Error(`This node does not have an active ${this.agent.label} turn`);
    }
    await this.agent.steer(node.threadId, node.turnId, text);
    this.activity(runId, nodeRunId, "info", `Steered: ${text}`);
  }

  async cancel(runId: string) {
    const run = this.requireRun(runId);
    this.nextAttempt(runId);
    this.canceledRuns.add(runId);
    for (const node of run.nodes) {
      const waiter = this.manualWaiters.get(node.id);
      if (waiter) {
        waiter.reject(new Error("Run canceled"));
        this.manualWaiters.delete(node.id);
      }
      if (node.threadId && node.turnId && ["running", "waiting_approval", "waiting_input"].includes(node.status)) {
        await this.agent.interrupt(node.threadId, node.turnId).catch(() => undefined);
      }
    }
    this.clearRuntimeState(runId);
    this.markRunStopped(run, "canceled", "Run canceled by the user");
  }

  private onAgentExit(error: Error) {
    for (const active of this.activeByThread.values()) this.failRun(active.runId, error, active.attempt);
    this.activeByThread.clear();
  }

  private failRun(runId: string, error: unknown, attempt?: number) {
    if (attempt !== undefined && !this.isCurrentAttempt(runId, attempt)) return;
    const run = this.database.getRun(runId);
    if (!run || ["failed", "canceled", "succeeded"].includes(run.status)) return;
    const message = error instanceof Error ? error.message : String(error);
    const status = this.canceledRuns.has(runId) ? "canceled" : "failed";
    this.markRunStopped(run, status, message);
    this.activity(run.id, null, "error", message);
    this.attentionNotification(status === "failed" ? "Workflow failed" : "Workflow canceled", `${run.workflowName}: ${message}`);
  }

  private markRunStopped(run: WorkflowRun, status: "failed" | "canceled", message: string) {
    run.status = status;
    run.error = message;
    run.completedAt = now();
    for (const node of run.nodes) {
      if (["running", "waiting_approval", "waiting_input"].includes(node.status)) {
        node.status = status;
        node.error = message;
        node.completedAt = now();
      } else if (["queued", "waiting_prompt"].includes(node.status)) {
        node.status = "skipped";
        node.error = message;
        node.completedAt = now();
      }
    }
    this.saveRun(run);
  }

  private requireRun(id: string) {
    const run = this.database.getRun(id);
    if (!run) throw new Error("Run not found");
    return run;
  }

  private requireRunNode(run: WorkflowRun, nodeId: string) {
    const node = run.nodes.find((item) => item.nodeId === nodeId);
    if (!node) throw new Error(`Run node not found: ${nodeId}`);
    return node;
  }

  private saveRun(run: WorkflowRun) {
    this.database.saveRun(run);
    this.publishRun(run);
  }

  private publishRun(run: WorkflowRun) {
    this.events.publish({ type: "run.updated", run });
  }

  private nextAttempt(runId: string) {
    const attempt = (this.attemptsByRun.get(runId) ?? 0) + 1;
    this.attemptsByRun.set(runId, attempt);
    return attempt;
  }

  private isCurrentAttempt(runId: string, attempt: number) {
    return this.attemptsByRun.get(runId) === attempt;
  }

  private activeStatus(run: WorkflowRun): WorkflowRun["status"] {
    return run.nodes.some((node) => ["waiting_prompt", "waiting_approval", "waiting_input"].includes(node.status))
      ? "waiting"
      : "running";
  }

  private clearRuntimeState(runId: string) {
    for (const [threadId, active] of this.activeByThread) {
      if (active.runId === runId) this.activeByThread.delete(threadId);
    }
    for (const [requestId, pending] of this.requestToNode) {
      if (pending.active.runId !== runId) continue;
      this.requestToNode.delete(requestId);
      this.database.deleteAttention(pending.requestId);
      this.events.publish({ type: "attention.resolved", requestId: pending.requestId });
    }
  }

  private activity(
    runId: string,
    nodeRunId: string | null,
    kind: ActivityEntry["kind"],
    text: string,
  ) {
    if (!text) return;
    const entry: ActivityEntry = {
      id: crypto.randomUUID(),
      runId,
      nodeRunId,
      kind,
      text,
      createdAt: now(),
    };
    this.database.addActivity(entry);
    this.events.publish({ type: "activity", entry });
  }

  private attentionNotification(title: string, body: string) {
    if (!this.events.hasClients()) this.notifications.notify(title, body);
  }
}

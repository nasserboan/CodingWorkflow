import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type {
  ActivityEntry,
  AttentionRequest,
  Project,
  SkillReference,
  WorkflowDefinition,
  WorkflowRun,
} from "@coding-workflows/contracts";
import type { AgentClient, AgentTurnResult } from "./agent-client.js";
import { ClaudeAgentClient } from "./claude-adapter.js";
import type { AppDatabase } from "./database.js";
import { EventHub } from "./event-hub.js";
import type { GitService } from "./git-service.js";
import type { NotificationService } from "./notification-service.js";
import { WorkflowScheduler } from "./scheduler.js";

const skill: SkillReference = { name: "review", path: "/skills/review/SKILL.md", description: "Review code", enabled: true };

const structuredOutput = {
  summary: "Reviewed",
  decisions: [],
  artifacts: [],
  validations: [],
  risks: [],
  nextPrompt: "Continue",
};

class StubAgent extends EventEmitter implements AgentClient {
  readonly label = "Stub";
  async start() {}
  stop() {}
  async listSkills() {
    return [skill];
  }
  async listModels() {
    return [];
  }
  async startThread() {
    return { threadId: "thread-1" };
  }
  async startTurn(): Promise<{ turnId: string }> {
    return { turnId: "turn-1" };
  }
  async waitForTurn(): Promise<AgentTurnResult> {
    return { status: "completed", structuredOutput };
  }
  async interrupt() {}
  async steer() {}
}

function fixture() {
  const workflow: WorkflowDefinition = {
    id: "workflow-1",
    projectId: "project-1",
    name: "Agent workflow",
    nodes: [
      {
        id: "one",
        skill,
        promptMode: "automatic",
        prompt: "Run review",
        promptPlaceholder: "",
        position: { x: 0, y: 0 },
      },
    ],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    createdAt: "2026-08-09T00:00:00.000Z",
    updatedAt: "2026-08-09T00:00:00.000Z",
  };
  const project: Project = {
    id: "project-1",
    name: "Project",
    rootPath: "/tmp/project",
    currentBranch: "main",
    dirty: false,
    createdAt: "2026-08-09T00:00:00.000Z",
    lastOpenedAt: "2026-08-09T00:00:00.000Z",
  };

  const runs = new Map<string, WorkflowRun>();
  const attention = new Map<string, AttentionRequest>();
  const activities: ActivityEntry[] = [];
  const database = {
    listRuns: () => [...runs.values()],
    getRun: (id: string) => runs.get(id),
    saveRun: (run: WorkflowRun) => runs.set(run.id, run),
    addActivity: (entry: ActivityEntry) => activities.push(entry),
    listAttention: () => [...attention.values()],
    saveAttention: (request: AttentionRequest) => attention.set(String(request.requestId), request),
    deleteAttention: (requestId: string | number) => attention.delete(String(requestId)),
  } as unknown as AppDatabase;

  const git = {
    defaultBaseRef: async () => "main",
    prepareWorkspace: async () => ({
      branchName: "workflow/test",
      branchCreated: true,
      workspacePath: "/tmp/workspace",
      warnings: [],
      linkedPaths: [],
    }),
    snapshot: async () => ({}),
    diffSnapshots: () => [{ path: "src/app.ts", change: "modified" as const }],
  } as unknown as GitService;

  const notifications = { notify: () => {} } as unknown as NotificationService;
  const events = new EventHub();
  return { workflow, project, database, git, notifications, events, runs, activities };
}

describe("WorkflowScheduler with a stub AgentClient", () => {
  it("runs a workflow to success through the AgentClient seam", async () => {
    const { workflow, project, database, git, notifications, events } = fixture();
    const scheduler = new WorkflowScheduler(database, git, new StubAgent(), events, notifications);

    const run = await scheduler.startRun(workflow, project);
    await vi.waitFor(() => {
      expect(database.getRun(run.id)?.status).toBe("succeeded");
    });
    const finished = database.getRun(run.id)!;
    expect(finished.nodes[0]?.handover).toMatchObject({
      summary: "Reviewed",
      changedFiles: [{ path: "src/app.ts", change: "modified" }],
    });
  });

  it("bridges attention events to the browser and routes the answer back", async () => {
    const { workflow, project, database, git, notifications, events } = fixture();
    const respond = vi.fn();

    class AttentionAgent extends StubAgent {
      private answered!: () => void;
      private readonly turnDone = new Promise<void>((resolve) => {
        this.answered = resolve;
      });
      override async startTurn() {
        setImmediate(() =>
          this.emit("attention", {
            requestId: 700,
            threadId: "thread-1",
            kind: "command_approval",
            title: "Command approval",
            detail: "npm test",
            payload: { command: "npm test" },
            respond: (result: unknown) => {
              respond(result);
              this.answered();
            },
            reject: () => {},
          }),
        );
        return { turnId: "turn-1" };
      }
      override async waitForTurn(): Promise<AgentTurnResult> {
        await this.turnDone;
        return { status: "completed", structuredOutput };
      }
    }

    const scheduler = new WorkflowScheduler(database, git, new AttentionAgent(), events, notifications);
    const run = await scheduler.startRun(workflow, project);

    await vi.waitFor(() => {
      expect(database.listAttention()).toHaveLength(1);
    });
    const request = database.listAttention()[0]!;
    expect(request).toMatchObject({ kind: "command_approval", detail: "npm test" });
    expect(database.getRun(run.id)?.nodes[0]?.status).toBe("waiting_approval");

    scheduler.answerAttention(request.requestId, { decision: "accept" });
    expect(respond).toHaveBeenCalledWith({ decision: "accept" });
    await vi.waitFor(() => {
      expect(database.getRun(run.id)?.status).toBe("succeeded");
    });
  });

  it("fails run start with an actionable error when the claude binary is missing", async () => {
    const { workflow, project, database, git, notifications, events } = fixture();
    const scheduler = new WorkflowScheduler(database, git, new ClaudeAgentClient(null), events, notifications);
    await expect(scheduler.startRun(workflow, project)).rejects.toThrow(/Claude Code CLI not found/);
  });

  it("fails the run when the turn ends without a completed status", async () => {
    const { workflow, project, database, git, notifications, events } = fixture();
    class FailingAgent extends StubAgent {
      override async waitForTurn(): Promise<AgentTurnResult> {
        return { status: "failed", error: "Turn exploded" };
      }
    }
    const scheduler = new WorkflowScheduler(database, git, new FailingAgent(), events, notifications);
    const run = await scheduler.startRun(workflow, project);
    await vi.waitFor(() => {
      expect(database.getRun(run.id)?.status).toBe("failed");
    });
    expect(database.getRun(run.id)?.error).toBe("Turn exploded");
  });
});

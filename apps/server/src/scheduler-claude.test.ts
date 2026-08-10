import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import type {
  ActivityEntry,
  AttentionRequest,
  Project,
  SkillReference,
  WorkflowDefinition,
  WorkflowNode,
  WorkflowRun,
} from "@coding-workflows/contracts";
import { ClaudeAgentClient } from "./claude-adapter.js";
import type { AppDatabase } from "./database.js";
import { EventHub } from "./event-hub.js";
import type { GitService } from "./git-service.js";
import type { NotificationService } from "./notification-service.js";
import { WorkflowScheduler } from "./scheduler.js";

const fixture = join(process.cwd(), "tests", "fake-claude.mjs");
const workspaceDir = mkdtempSync(join(tmpdir(), "claude-run-"));

afterAll(() => rmSync(workspaceDir, { recursive: true, force: true }));

function skillFor(name: string): SkillReference {
  return { name, path: `/skills/${name}/SKILL.md`, description: name, enabled: true };
}

function node(id: string, index: number): WorkflowNode {
  return {
    id,
    skill: skillFor(id),
    promptMode: "automatic",
    prompt: `Run ${id}`,
    promptPlaceholder: "",
    position: { x: index * 100, y: 0 },
  };
}

function fixtureState(nodes: WorkflowNode[], edges: Array<{ source: string; target: string }>) {
  const workflow: WorkflowDefinition = {
    id: "workflow-1",
    projectId: "project-1",
    name: "Claude workflow",
    nodes,
    edges: edges.map(({ source, target }) => ({ id: `${source}-${target}`, source, target })),
    viewport: { x: 0, y: 0, zoom: 1 },
    createdAt: "2026-08-09T00:00:00.000Z",
    updatedAt: "2026-08-09T00:00:00.000Z",
  };
  const project: Project = {
    id: "project-1",
    name: "Project",
    rootPath: workspaceDir,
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
      branchName: "workflow/claude",
      branchCreated: true,
      workspacePath: workspaceDir,
      warnings: [],
      linkedPaths: [],
    }),
    snapshot: async () => ({}),
    diffSnapshots: () => [],
  } as unknown as GitService;

  const notifications = { notify: () => {} } as unknown as NotificationService;
  const events = new EventHub();
  return { workflow, project, database, git, notifications, events, activities };
}

// The scheduler validates node skills against agent.listSkills by path; the fake
// claude only lists "review", so bypass validation with the skills the workflow uses.
function schedulerWith(state: ReturnType<typeof fixtureState>, agent: ClaudeAgentClient, autoApprove = true) {
  vi.spyOn(agent, "listSkills").mockImplementation(async () =>
    state.workflow.nodes.map((item) => item.skill),
  );
  const scheduler = new WorkflowScheduler(state.database, state.git, agent, state.events, state.notifications);
  // Play the browser: approve every attention request as it is published.
  if (autoApprove) {
    state.events.on("event", (event: { type: string; request?: { requestId: string | number } }) => {
      if (event.type === "attention.requested" && event.request) {
        scheduler.answerAttention(event.request.requestId, { decision: "accept" });
      }
    });
  }
  return scheduler;
}

describe("WorkflowScheduler on the Claude backend", () => {
  it("completes a workflow with a parallel batch, handovers flowing between steps", async () => {
    const state = fixtureState(
      [node("prepare", 0), node("security", 1), node("performance", 2)],
      [
        { source: "prepare", target: "security" },
        { source: "prepare", target: "performance" },
      ],
    );
    const agent = new ClaudeAgentClient(fixture);
    const scheduler = schedulerWith(state, agent);

    const run = await scheduler.startRun(state.workflow, state.project);
    await vi.waitFor(
      () => {
        expect(state.database.getRun(run.id)?.status).toBe("succeeded");
      },
      { timeout: 10_000 },
    );

    const finished = state.database.getRun(run.id)!;
    for (const runNode of finished.nodes) {
      expect(runNode.status).toBe("succeeded");
      expect(runNode.handover?.summary).toContain(`/${runNode.skillName} Run ${runNode.skillName}`);
      // The fake records whether its prompt embedded predecessor handovers.
      expect(runNode.handover?.decisions).toContain(
        runNode.skillName === "prepare" ? "no-predecessor-handovers" : "saw-predecessor-handovers",
      );
    }
    const activityText = state.activities.map((entry) => entry.text);
    expect(activityText).toContain("Working on the step.");
    expect(activityText).toContain("npm test");
    expect(activityText).toContain("2 tests passed");
  });

  it("cancel interrupts a running Claude step and marks the run canceled", async () => {
    const state = fixtureState([node("prepare", 0)], []);
    const agent = new ClaudeAgentClient(fixture);
    // No auto-approve: the fake blocks on its command approval, keeping the turn in flight.
    const scheduler = schedulerWith(state, agent, false);
    // cancel() swallows interrupt errors, so watch the call itself to prove the turn was stopped.
    const interrupt = vi.spyOn(agent, "interrupt");

    const run = await scheduler.startRun(state.workflow, state.project);
    await vi.waitFor(
      () => {
        expect(state.database.listAttention()).toHaveLength(1);
      },
      { timeout: 10_000 },
    );

    await scheduler.cancel(run.id);
    expect(interrupt).toHaveBeenCalledTimes(1);
    await expect(interrupt.mock.results[0]!.value).resolves.toBeUndefined();
    const finished = state.database.getRun(run.id)!;
    expect(finished.status).toBe("canceled");
    expect(finished.nodes[0]?.status).toBe("canceled");
    // The pending approval died with the turn.
    expect(state.database.listAttention()).toHaveLength(0);
  });

  it("restarts a failed run from a step", async () => {
    const state = fixtureState([node("prepare", 0)], []);
    const agent = new ClaudeAgentClient(fixture);
    const scheduler = schedulerWith(state, agent);

    writeFileSync(join(workspaceDir, "fail-turn"), "");
    const run = await scheduler.startRun(state.workflow, state.project);
    await vi.waitFor(
      () => {
        expect(state.database.getRun(run.id)?.status).toBe("failed");
      },
      { timeout: 10_000 },
    );
    expect(state.database.getRun(run.id)?.error).toContain("error_max_structured_output_retries");

    rmSync(join(workspaceDir, "fail-turn"));
    scheduler.restartFromNode(run.id, "prepare");
    await vi.waitFor(
      () => {
        expect(state.database.getRun(run.id)?.status).toBe("succeeded");
      },
      { timeout: 10_000 },
    );
    expect(state.database.getRun(run.id)?.nodes[0]?.handover?.summary).toContain("/prepare Run prepare");
  });
});

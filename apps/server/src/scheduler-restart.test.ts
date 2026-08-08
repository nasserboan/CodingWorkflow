import { describe, expect, it } from "vitest";
import type { Handover, WorkflowDefinition, WorkflowRun } from "@coding-workflows/contracts";
import { parallelExecutionBatches, resetRunFromNode } from "./scheduler.js";

const handover: Handover = {
  summary: "Done",
  decisions: [],
  artifacts: [],
  changedFiles: [],
  validations: [],
  risks: [],
  nextPrompt: "Continue",
};

function fixture() {
  const workflow: WorkflowDefinition = {
    id: "workflow-1",
    projectId: "project-1",
    name: "Restart workflow",
    nodes: ["one", "two", "three"].map((id, index) => ({
      id,
      skill: { name: id, path: `/skills/${id}/SKILL.md`, description: id, enabled: true },
      promptMode: "automatic" as const,
      prompt: `Run ${id}`,
      promptPlaceholder: "",
      position: { x: index * 100, y: 0 },
    })),
    edges: [
      { id: "one-two", source: "one", target: "two" },
      { id: "two-three", source: "two", target: "three" },
    ],
    viewport: { x: 0, y: 0, zoom: 1 },
    createdAt: "2026-08-04T00:00:00.000Z",
    updatedAt: "2026-08-04T00:00:00.000Z",
  };
  const run: WorkflowRun = {
    id: "run-1",
    workflowId: workflow.id,
    workflowName: workflow.name,
    workflowSnapshot: workflow,
    projectId: workflow.projectId,
    status: "failed",
    baseRef: "main",
    branchName: "workflow/restart",
    branchCreated: true,
    workspacePath: "/tmp/restart",
    error: "Step failed",
    createdAt: "2026-08-04T00:00:00.000Z",
    completedAt: "2026-08-04T00:01:00.000Z",
    nodes: workflow.nodes.map((node, index) => ({
      id: `run-${node.id}`,
      runId: "run-1",
      nodeId: node.id,
      skillName: node.skill.name,
      status: index === 0 ? "succeeded" as const : index === 1 ? "failed" as const : "skipped" as const,
      threadId: index < 2 ? `thread-${node.id}` : null,
      turnId: index < 2 ? `turn-${node.id}` : null,
      runtimePrompt: node.prompt,
      handover: index === 0 ? handover : null,
      error: index === 0 ? null : "Step failed",
      startedAt: index < 2 ? "2026-08-04T00:00:00.000Z" : null,
      completedAt: "2026-08-04T00:01:00.000Z",
    })),
  };
  return { workflow, run };
}

describe("resetRunFromNode", () => {
  it("preserves earlier handovers and resets the selected and later steps", () => {
    const { workflow, run } = fixture();
    expect([...resetRunFromNode(run, workflow, "two")]).toEqual(["two", "three"]);
    expect(run.status).toBe("preparing");
    expect(run.nodes[0]?.handover).toEqual(handover);
    expect(run.nodes[1]).toMatchObject({ status: "queued", handover: null, error: null, threadId: null });
    expect(run.nodes[2]).toMatchObject({ status: "queued", handover: null, error: null, threadId: null });
  });

  it("rejects restart points after an incomplete earlier step", () => {
    const { workflow, run } = fixture();
    expect(() => resetRunFromNode(run, workflow, "three")).toThrow("Restart from two or an earlier incomplete step");
  });
});

describe("parallelExecutionBatches", () => {
  it("runs ready review branches together and waits before the join", () => {
    const workflow: WorkflowDefinition = {
      id: "parallel-flow",
      projectId: "project-1",
      name: "Parallel review",
      nodes: ["prepare", "security", "performance", "tests", "handoff"].map((id, index) => ({
        id,
        skill: { name: id, path: `/skills/${id}/SKILL.md`, description: id, enabled: true },
        promptMode: "automatic" as const,
        prompt: `Run ${id}`,
        promptPlaceholder: "",
        position: { x: index * 100, y: 0 },
      })),
      edges: [
        { id: "prepare-security", source: "prepare", target: "security" },
        { id: "prepare-performance", source: "prepare", target: "performance" },
        { id: "prepare-tests", source: "prepare", target: "tests" },
        { id: "security-handoff", source: "security", target: "handoff" },
        { id: "performance-handoff", source: "performance", target: "handoff" },
        { id: "tests-handoff", source: "tests", target: "handoff" },
      ],
      viewport: { x: 0, y: 0, zoom: 1 },
      createdAt: "2026-08-05T00:00:00.000Z",
      updatedAt: "2026-08-05T00:00:00.000Z",
    };

    expect(parallelExecutionBatches(workflow).map((batch) => batch.map((node) => node.id))).toEqual([
      ["prepare"],
      ["security", "performance", "tests"],
      ["handoff"],
    ]);
  });
});

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkflowDefinition, WorkflowRun } from "@coding-workflows/contracts";
import { RunPanel } from "./RunPanel.js";

const workflow: WorkflowDefinition = {
  id: "workflow-1",
  projectId: "project-1",
  name: "Manual workflow",
  nodes: [{
    id: "node-1",
    skill: {
      name: "visual-plan",
      path: "/skills/visual-plan/SKILL.md",
      description: "Create a visual plan.",
      displayName: "Visual Plan",
      scope: "user",
      enabled: true,
    },
    promptMode: "manual",
    prompt: "",
    promptPlaceholder: "Describe the plan.",
    position: { x: 0, y: 0 },
  }],
  edges: [],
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
  status: "waiting",
  baseRef: "main",
  branchName: "feature/manual-run",
  branchCreated: true,
  workspacePath: "/tmp/manual-run",
  error: null,
  createdAt: "2026-08-04T00:00:00.000Z",
  completedAt: null,
  nodes: [{
    id: "node-run-1",
    runId: "run-1",
    nodeId: "node-1",
    skillName: "visual-plan",
    status: "waiting_prompt",
    threadId: null,
    turnId: null,
    runtimePrompt: null,
    handover: null,
    error: null,
    startedAt: null,
    completedAt: null,
  }],
};

describe("RunPanel", () => {
  beforeEach(() => localStorage.clear());

  it("shows prompt submission failures and preserves the prompt", async () => {
    const onPrompt = vi.fn().mockRejectedValue(new Error("This run is no longer waiting for a prompt"));
    render(
      <RunPanel
        run={run}
        workflow={workflow}
        activities={[]}
        attention={[]}
        onLoadActivities={() => undefined}
        onOpenZed={vi.fn()}
        onPrompt={onPrompt}
        onSteer={vi.fn()}
        onAnswer={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Write prompt" }));
    expect(screen.getByRole("dialog", { name: "visual-plan" })).toBeInTheDocument();
    const prompt = screen.getByPlaceholderText("Enter the prompt for this step…");
    fireEvent.change(prompt, { target: { value: "Plan the new city pages" } });
    fireEvent.click(screen.getByRole("button", { name: "Start step" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("This run is no longer waiting for a prompt");
    expect(prompt).toHaveValue("Plan the new city pages");
    await waitFor(() => expect(screen.getByRole("button", { name: "Start step" })).toBeEnabled());
  });
});

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { RunNode } from "@coding-workflows/contracts";
import { NodeInspector } from "./NodeInspector.js";

describe("NodeInspector", () => {
  it("shows the selected block handover", () => {
    const onCollapse = vi.fn();
    const onRestart = vi.fn().mockResolvedValue(undefined);
    const onChange = vi.fn();
    const runNode: RunNode = {
      id: "node-run-1",
      runId: "run-1",
      nodeId: "node-1",
      skillName: "visual-plan",
      status: "succeeded",
      threadId: "thread-1",
      turnId: "turn-1",
      runtimePrompt: "Plan the work",
      handover: {
        summary: "Created the implementation plan.",
        decisions: ["Use the existing API."],
        artifacts: [{ path: "https://example.com/plan", description: "Published plan" }],
        changedFiles: [{ path: "src/app.ts", change: "modified" }],
        validations: [{ command: "npm test", result: "passed", summary: "Tests passed" }],
        risks: ["Review the rollout."],
        nextPrompt: "Implement the approved plan.",
      },
      error: null,
      startedAt: "2026-08-04T00:00:00.000Z",
      completedAt: "2026-08-04T00:01:00.000Z",
    };

    render(
      <NodeInspector
        data={{
          skill: { name: "visual-plan", path: "/skills/visual-plan/SKILL.md", description: "Create a plan.", enabled: true },
          promptMode: "automatic",
          prompt: "Plan the work",
          promptPlaceholder: "",
          model: "",
          reasoningEffort: "",
        }}
        models={[{
          model: "gpt-test",
          displayName: "GPT Test",
          description: "Test model",
          supportedReasoningEfforts: ["low", "high"],
          defaultReasoningEffort: "low",
          isDefault: true,
        }]}
        runNode={runNode}
        onCollapse={onCollapse}
        restartable
        onRestart={onRestart}
        onChange={onChange}
        onDelete={vi.fn()}
      />,
    );

    expect(screen.getByText("Created the implementation plan.")).toBeInTheDocument();
    expect(screen.getByText("Artifacts (1)")).toBeInTheDocument();
    expect(screen.getByText("Changed files (1)")).toBeInTheDocument();
    expect(screen.getByText("Raw handover JSON")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Model"), { target: { value: "gpt-test" } });
    expect(onChange).toHaveBeenCalledWith({ model: "gpt-test", reasoningEffort: "" });
    fireEvent.change(screen.getByLabelText("Reasoning effort"), { target: { value: "high" } });
    expect(onChange).toHaveBeenCalledWith({ reasoningEffort: "high" });
    fireEvent.click(screen.getByRole("button", { name: "Hide step sidebar" }));
    expect(onCollapse).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Restart from this step" }));
    expect(onRestart).toHaveBeenCalledOnce();
  });
});

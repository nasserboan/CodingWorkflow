import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RunDialog } from "./RunDialog.js";

describe("RunDialog", () => {
  it("submits the selected base ref and custom branch name", () => {
    const onRun = vi.fn().mockResolvedValue(undefined);
    render(
      <RunDialog
        open
        workflowName="Review flow"
        defaultBaseRef="main"
        busy={false}
        onCancel={() => undefined}
        onRun={onRun}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText("main, develop, or a commit SHA"), {
      target: { value: "develop" },
    });
    fireEvent.change(screen.getByPlaceholderText("feature/my-workflow-run"), {
      target: { value: "feature/review-run" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start run" }));

    expect(onRun).toHaveBeenCalledWith({
      baseRef: "develop",
      branchName: "feature/review-run",
    });
  });
});

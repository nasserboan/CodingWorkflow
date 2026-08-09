import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AttentionCard } from "./AttentionCard.js";

describe("AttentionCard", () => {
  afterEach(cleanup);
  it("submits a command approval decision", async () => {
    const onRespond = vi.fn().mockResolvedValue(undefined);
    render(
      <AttentionCard
        request={{
          requestId: 1,
          runId: "run",
          nodeRunId: "node",
          kind: "command_approval",
          title: "Command approval",
          detail: "npm test",
          payload: { method: "item/commandExecution/requestApproval", params: { command: "npm test" } },
          createdAt: new Date(0).toISOString(),
        }}
        onRespond={onRespond}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve once" }));
    expect(onRespond).toHaveBeenCalledWith({ decision: "accept" });
  });

  it("collects structured answers for Codex questions", async () => {
    const onRespond = vi.fn().mockResolvedValue(undefined);
    render(
      <AttentionCard
        request={{
          requestId: 2,
          runId: "run",
          nodeRunId: "node",
          kind: "user_input",
          title: "Question",
          detail: "Choose",
          payload: { method: "item/tool/requestUserInput", params: { questions: [{ id: "strategy", header: "Strategy", question: "Which?", options: [{ label: "Safe", description: "Safe" }] }] } },
          createdAt: new Date(0).toISOString(),
        }}
        onRespond={onRespond}
      />,
    );
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Safe" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(onRespond).toHaveBeenCalledWith({ answers: { strategy: { answers: ["Safe"] } } });
  });

  it("renders a diff preview for Claude file approvals and submits the decision", async () => {
    const onRespond = vi.fn().mockResolvedValue(undefined);
    render(
      <AttentionCard
        request={{
          requestId: "req-1",
          runId: "run",
          nodeRunId: "node",
          kind: "file_approval",
          title: "File change approval",
          detail: "src/app.ts",
          payload: { toolName: "Edit", input: { file_path: "src/app.ts", old_string: "const a = 1;", new_string: "const a = 2;" } },
          createdAt: new Date(0).toISOString(),
        }}
        onRespond={onRespond}
      />,
    );
    expect(screen.getByText("const a = 1;")).toBeInTheDocument();
    expect(screen.getByText("const a = 2;")).toBeInTheDocument();
    // No session-scoped grant exists on Claude, so the button is not offered.
    expect(screen.queryByRole("button", { name: "For session" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Approve once" }));
    expect(onRespond).toHaveBeenCalledWith({ decision: "accept" });
  });

  it("previews every hunk of a MultiEdit approval", async () => {
    render(
      <AttentionCard
        request={{
          requestId: "req-4",
          runId: "run",
          nodeRunId: "node",
          kind: "file_approval",
          title: "File change approval",
          detail: "src/app.ts",
          payload: {
            toolName: "MultiEdit",
            input: {
              file_path: "src/app.ts",
              edits: [
                { old_string: "let x = 1;", new_string: "let x = 2;" },
                { old_string: "let y = 3;", new_string: "let y = 4;" },
              ],
            },
          },
          createdAt: new Date(0).toISOString(),
        }}
        onRespond={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    expect(screen.getByText("let x = 2;")).toBeInTheDocument();
    expect(screen.getByText("let y = 4;")).toBeInTheDocument();
  });

  it("answers Claude questions keyed by question text", async () => {
    const onRespond = vi.fn().mockResolvedValue(undefined);
    render(
      <AttentionCard
        request={{
          requestId: "req-2",
          runId: "run",
          nodeRunId: "node",
          kind: "user_input",
          title: "Claude needs input",
          detail: "Answer the questions to continue this step",
          payload: {
            toolName: "AskUserQuestion",
            input: {
              questions: [
                {
                  question: "Which strategy?",
                  header: "Strategy",
                  options: [
                    { label: "Safe", description: "Safe path" },
                    { label: "Fast", description: "Fast path" },
                  ],
                  multiSelect: false,
                },
              ],
            },
          },
          createdAt: new Date(0).toISOString(),
        }}
        onRespond={onRespond}
      />,
    );
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Safe" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(onRespond).toHaveBeenCalledWith({ answers: { "Which strategy?": "Safe" } });
  });

  it("offers allow and deny for Claude permission escalations", async () => {
    const onRespond = vi.fn().mockResolvedValue(undefined);
    render(
      <AttentionCard
        request={{
          requestId: "req-3",
          runId: "run",
          nodeRunId: "node",
          kind: "permissions",
          title: "Permission request",
          detail: "Command requires sandbox override",
          payload: { toolName: "Bash", input: { command: "rm -rf dist" }, decisionReason: "Command requires sandbox override" },
          createdAt: new Date(0).toISOString(),
        }}
        onRespond={onRespond}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(onRespond).toHaveBeenCalledWith({ decision: "decline" });
  });
});

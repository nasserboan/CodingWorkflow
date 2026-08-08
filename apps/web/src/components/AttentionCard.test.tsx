import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AttentionCard } from "./AttentionCard.js";

describe("AttentionCard", () => {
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
});

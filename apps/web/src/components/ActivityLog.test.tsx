import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ActivityEntry } from "@coding-workflows/contracts";
import { ActivityLog, groupActivities } from "./ActivityLog.js";

function entry(id: string, text: string, kind: ActivityEntry["kind"] = "output"): ActivityEntry {
  return {
    id,
    runId: "run-1",
    nodeRunId: "node-run-1",
    kind,
    text,
    createdAt: "2026-08-04T13:50:54.000Z",
  };
}

describe("ActivityLog", () => {
  it("coalesces adjacent streamed output chunks", () => {
    expect(groupActivities([
      entry("1", "{\"summary\":"),
      entry("2", "\"Done\"}"),
      entry("3", "Complete", "agent"),
    ])).toMatchObject([
      { text: "{\"summary\":\"Done\"}", entryIds: ["1", "2"] },
      { text: "Complete", entryIds: ["3"] },
    ]);
  });

  it("coalesces output by step when parallel streams interleave", () => {
    const other = { ...entry("2", "other"), nodeRunId: "node-run-2" };
    expect(groupActivities([
      entry("1", "{\"summary\":"),
      other,
      entry("3", "\"Done\"}"),
    ])).toMatchObject([
      { nodeRunId: "node-run-1", text: "{\"summary\":\"Done\"}", entryIds: ["1", "3"] },
      { nodeRunId: "node-run-2", text: "other", entryIds: ["2"] },
    ]);
  });

  it("renders complete JSON as an expanded formatted block", () => {
    const { container } = render(
      <ActivityLog entries={[entry("1", "{\"summary\":"), entry("2", "\"Done\"}")]} />,
    );

    expect(screen.getByText("Structured response")).toBeInTheDocument();
    expect(container.querySelector("details")).toHaveAttribute("open");
    expect(container.querySelector("pre")).toHaveTextContent(/"summary": "Done"/);
  });
});

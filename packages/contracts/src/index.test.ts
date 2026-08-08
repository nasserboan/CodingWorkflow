import { describe, expect, it } from "vitest";
import { handoverSchema, workflowEdgeSchema, workflowNodeSchema } from "./index.js";

describe("workflow contracts", () => {
  const skill = { name: "review", path: "/skills/review/SKILL.md", description: "Review", enabled: true };

  it("requires saved prompts for automatic nodes", () => {
    expect(() => workflowNodeSchema.parse({
      id: "node-1",
      skill,
      promptMode: "automatic",
      prompt: "",
      promptPlaceholder: "",
      position: { x: 0, y: 0 },
    })).toThrow("Automatic nodes require a prompt");
  });

  it("allows manual nodes to defer their prompt", () => {
    expect(workflowNodeSchema.parse({
      id: "node-1",
      skill,
      promptMode: "manual",
      prompt: "",
      promptPlaceholder: "Describe the bug",
      position: { x: 0, y: 0 },
    }).promptMode).toBe("manual");
  });

  it("preserves per-step model settings", () => {
    expect(workflowNodeSchema.parse({
      id: "node-1",
      skill,
      promptMode: "automatic",
      prompt: "Review the code",
      promptPlaceholder: "",
      model: "gpt-5.4",
      reasoningEffort: "high",
      position: { x: 0, y: 0 },
    })).toMatchObject({ model: "gpt-5.4", reasoningEffort: "high" });
  });

  it("validates structured handovers", () => {
    expect(handoverSchema.parse({
      summary: "Done",
      decisions: [],
      artifacts: [],
      changedFiles: [{ path: "src/app.ts", change: "modified" }],
      validations: [{ command: null, result: "passed", summary: "Tests pass" }],
      risks: [],
      nextPrompt: "Review the change",
    }).summary).toBe("Done");
  });

  it("preserves edge attachment sides", () => {
    expect(workflowEdgeSchema.parse({
      id: "edge-1",
      source: "node-1",
      target: "node-2",
      sourceHandle: "bottom",
      targetHandle: "top",
    })).toMatchObject({ sourceHandle: "bottom", targetHandle: "top" });
  });
});

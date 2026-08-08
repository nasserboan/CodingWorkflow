import { describe, expect, it } from "vitest";
import type { WorkflowDefinition, WorkflowNode } from "@coding-workflows/contracts";
import { predecessorIds, validateAndOrder } from "./graph.js";

function node(id: string, x: number, y = 0): WorkflowNode {
  return {
    id,
    skill: { name: id, path: `/${id}/SKILL.md`, description: id, enabled: true },
    promptMode: "automatic",
    prompt: id,
    promptPlaceholder: "",
    position: { x, y },
  };
}

function workflow(nodes: WorkflowNode[], edges: WorkflowDefinition["edges"]): WorkflowDefinition {
  const timestamp = new Date(0).toISOString();
  return {
    id: "workflow",
    name: "Test",
    projectId: "project",
    nodes,
    edges,
    viewport: { x: 0, y: 0, zoom: 1 },
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

describe("DAG ordering", () => {
  it("orders branches deterministically and joins after predecessors", () => {
    const value = workflow(
      [node("root", 0), node("lower", 100, 100), node("upper", 100, 0), node("join", 200)],
      [
        { id: "1", source: "root", target: "lower" },
        { id: "2", source: "root", target: "upper" },
        { id: "3", source: "lower", target: "join" },
        { id: "4", source: "upper", target: "join" },
      ],
    );
    expect(validateAndOrder(value).map((item) => item.id)).toEqual(["root", "upper", "lower", "join"]);
    expect(predecessorIds(value, "join")).toEqual(["lower", "upper"]);
  });

  it("rejects cycles", () => {
    const value = workflow([node("a", 0), node("b", 1)], [
      { id: "1", source: "a", target: "b" },
      { id: "2", source: "b", target: "a" },
    ]);
    expect(() => validateAndOrder(value)).toThrow("acyclic");
  });

  it("rejects edges that reference missing nodes", () => {
    const value = workflow([node("a", 0)], [{ id: "1", source: "a", target: "missing" }]);
    expect(() => validateAndOrder(value)).toThrow("missing node");
  });
});

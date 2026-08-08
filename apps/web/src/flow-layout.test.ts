import { describe, expect, it } from "vitest";
import { inferConnectionHandles } from "./flow-layout.js";

describe("inferConnectionHandles", () => {
  it("uses facing horizontal anchors", () => {
    expect(inferConnectionHandles({ x: 0, y: 0 }, { x: 200, y: 20 })).toEqual({
      sourceHandle: "right",
      targetHandle: "left",
    });
  });

  it("uses facing vertical anchors", () => {
    expect(inferConnectionHandles({ x: 20, y: 300 }, { x: 0, y: 0 })).toEqual({
      sourceHandle: "top",
      targetHandle: "bottom",
    });
  });
});

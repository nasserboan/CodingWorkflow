import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { clampPanelSize, ResizeHandle } from "./ResizeHandle.js";

describe("ResizeHandle", () => {
  it("clamps panel dimensions", () => {
    expect(clampPanelSize(100, 180, 480)).toBe(180);
    expect(clampPanelSize(300, 180, 480)).toBe(300);
    expect(clampPanelSize(600, 180, 480)).toBe(480);
  });

  it("supports keyboard resizing", () => {
    const onChange = vi.fn();
    render(
      <ResizeHandle
        orientation="horizontal"
        value={250}
        min={180}
        max={480}
        label="Resize skills sidebar"
        onChange={onChange}
      />,
    );

    fireEvent.keyDown(screen.getByRole("separator", { name: "Resize skills sidebar" }), { key: "ArrowRight" });
    expect(onChange).toHaveBeenCalledWith(266);
  });
});

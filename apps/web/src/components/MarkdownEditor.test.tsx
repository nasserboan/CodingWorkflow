import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MarkdownEditor } from "./MarkdownEditor.js";

describe("MarkdownEditor", () => {
  it("adds Markdown formatting around selected text", () => {
    const onChange = vi.fn();
    render(<MarkdownEditor value="Make this bold" onChange={onChange} />);
    const editor = screen.getByRole("textbox") as HTMLTextAreaElement;
    editor.setSelectionRange(10, 14);
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    expect(onChange).toHaveBeenCalledWith("Make this **bold**");
  });
});

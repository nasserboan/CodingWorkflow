import { Bold, Code, Heading2, Italic, List } from "lucide-react";
import { useRef } from "react";

type Props = {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
};

export function MarkdownEditor({ value, onChange, placeholder, autoFocus }: Props) {
  const textarea = useRef<HTMLTextAreaElement>(null);

  const format = (before: string, after = before) => {
    const input = textarea.current;
    if (!input) return;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    const selected = value.slice(start, end);
    onChange(`${value.slice(0, start)}${before}${selected}${after}${value.slice(end)}`);
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(start + before.length, end + before.length);
    });
  };

  return (
    <div className="markdown-editor">
      <div className="markdown-toolbar" role="toolbar" aria-label="Markdown formatting">
        <button type="button" onClick={() => format("**")} title="Bold" aria-label="Bold"><Bold size={14} /></button>
        <button type="button" onClick={() => format("_")} title="Italic" aria-label="Italic"><Italic size={14} /></button>
        <button type="button" onClick={() => format("## ", "")} title="Heading" aria-label="Heading"><Heading2 size={14} /></button>
        <button type="button" onClick={() => format("- ", "")} title="Bulleted list" aria-label="Bulleted list"><List size={14} /></button>
        <button type="button" onClick={() => format("`")} title="Inline code" aria-label="Inline code"><Code size={14} /></button>
        <span>Markdown</span>
      </div>
      <textarea
        ref={textarea}
        autoFocus={autoFocus}
        rows={12}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
      />
    </div>
  );
}

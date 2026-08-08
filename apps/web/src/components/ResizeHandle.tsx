import type { PointerEvent as ReactPointerEvent } from "react";

type Props = {
  orientation: "horizontal" | "vertical";
  value: number;
  min: number;
  max: number;
  direction?: 1 | -1;
  label: string;
  className?: string;
  hidden?: boolean;
  onChange: (value: number) => void;
};

export function clampPanelSize(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function ResizeHandle({
  orientation,
  value,
  min,
  max,
  direction = 1,
  label,
  className = "",
  hidden = false,
  onChange,
}: Props) {
  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startPosition = orientation === "horizontal" ? event.clientX : event.clientY;
    const startValue = value;
    document.body.classList.add(orientation === "horizontal" ? "resizing-columns" : "resizing-rows");

    const move = (moveEvent: PointerEvent) => {
      const position = orientation === "horizontal" ? moveEvent.clientX : moveEvent.clientY;
      onChange(clampPanelSize(startValue + (position - startPosition) * direction, min, max));
    };
    const stop = () => {
      document.body.classList.remove("resizing-columns", "resizing-rows");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop, { once: true });
  };

  return (
    <div
      className={`resize-handle resize-${orientation} ${className}`}
      role="separator"
      aria-label={label}
      aria-orientation={orientation}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(value)}
      hidden={hidden}
      tabIndex={hidden ? -1 : 0}
      onPointerDown={startResize}
      onKeyDown={(event) => {
        const decrease = orientation === "horizontal" ? event.key === "ArrowLeft" : event.key === "ArrowDown";
        const increase = orientation === "horizontal" ? event.key === "ArrowRight" : event.key === "ArrowUp";
        if (!decrease && !increase) return;
        event.preventDefault();
        onChange(clampPanelSize(value + (increase ? 16 : -16), min, max));
      }}
    />
  );
}

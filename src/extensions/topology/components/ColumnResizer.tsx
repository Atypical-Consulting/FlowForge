import { useRef } from "react";
import { cn } from "@/framework/lib/utils";
import { LANE_WIDTH } from "../lib/columns";

interface ColumnResizerProps {
  title: string;
  width: number;
  min: number;
  max: number;
  /** On which side of its column it is; that is where the column grows. */
  side: "left" | "right";
  /** The width while dragging. */
  onPreview: (width: number | null) => void;
  /** The width to remember; null for the automatic one. */
  onResize: (width: number | null) => void;
}

/** Drag, or arrow keys; a double-click goes back to the automatic width. */
export function ColumnResizer({
  title,
  width,
  min,
  max,
  side,
  onPreview,
  onResize,
}: ColumnResizerProps) {
  const start = useRef<{ x: number; width: number } | null>(null);
  const sign = side === "right" ? 1 : -1;
  const clamp = (value: number) => Math.max(min, Math.min(value, max));
  const at = (clientX: number) =>
    start.current
      ? clamp(
          Math.round(start.current.width + sign * (clientX - start.current.x)),
        )
      : width;
  const stop = () => {
    start.current = null;
    onPreview(null);
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: an <hr> cannot be a resize handle
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${title}`}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      className={cn(
        "absolute inset-y-1 z-10 w-px cursor-col-resize touch-none bg-ctp-surface1 outline-none",
        "hover:bg-ctp-blue focus-visible:bg-ctp-blue focus-visible:ring-2 focus-visible:ring-ctp-blue",
        // A wider target than the line it draws
        "after:absolute after:inset-y-0 after:-inset-x-1.5",
        side === "right" ? "right-0" : "left-0",
      )}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, width };
      }}
      onPointerMove={(e) => {
        if (start.current) onPreview(at(e.clientX));
      }}
      onPointerUp={(e) => {
        // Not a click, which would freeze the automatic width
        if (start.current && at(e.clientX) !== start.current.width)
          onResize(at(e.clientX));
        stop();
      }}
      onPointerCancel={stop}
      onDoubleClick={() => onResize(null)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        if (e.altKey) return; // moves between blades
        e.preventDefault();
        const step = (e.key === "ArrowRight" ? LANE_WIDTH : -LANE_WIDTH) * sign;
        onResize(clamp(width + step));
      }}
    />
  );
}

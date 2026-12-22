import { type PointerEvent, useEffect, useState } from "react";
import { cn } from "../lib/utils";

const STEP = 24;

interface BladeResizerProps {
  /** Title of the blade on its left, whose width it sets. */
  title: string;
  width: number;
  min: number;
  max: number;
  /** Called while dragging. */
  onPreview: (width: number | null) => void;
  /** The width to remember; null for the automatic one. */
  onResize: (width: number | null) => void;
}

/** Drag, or arrow keys; a double-click goes back to the automatic width. */
export function BladeResizer({
  title,
  width,
  min,
  max,
  onPreview,
  onResize,
}: BladeResizerProps) {
  const [drag, setDrag] = useState<{ x: number; width: number } | null>(null);
  // Closed in the middle of a drag, no pointer event will end it.
  useEffect(() => () => onPreview(null), [onPreview]);
  const clamp = (value: number) =>
    Math.round(Math.max(min, Math.min(value, max)));
  const at = (e: PointerEvent) =>
    clamp((drag?.width ?? width) + e.clientX - (drag?.x ?? e.clientX));

  return (
    // biome-ignore lint/a11y/useSemanticElements: an <hr> cannot be a resize handle
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${title}`}
      aria-valuenow={Math.round(width)}
      aria-valuemin={min}
      aria-valuemax={Math.round(max)}
      tabIndex={0}
      className={cn(
        "relative w-1 shrink-0 cursor-col-resize touch-none bg-ctp-surface0 transition-colors hover:bg-ctp-blue focus-visible:bg-ctp-blue outline-none",
        // A wider target than the line it draws
        "after:absolute after:inset-y-0 after:-inset-x-1 after:z-10",
        drag && "bg-ctp-blue",
      )}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ x: e.clientX, width });
      }}
      onPointerMove={(e) => {
        if (drag) onPreview(at(e));
      }}
      onPointerUp={(e) => {
        // Not a click, which would freeze the automatic width
        if (drag && at(e) !== clamp(drag.width)) onResize(at(e));
        setDrag(null);
        onPreview(null);
      }}
      onPointerCancel={() => {
        setDrag(null);
        onPreview(null);
      }}
      onDoubleClick={() => onResize(null)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        if (e.altKey) return; // moves between blades
        e.preventDefault();
        onResize(clamp(width + (e.key === "ArrowLeft" ? -STEP : STEP)));
      }}
    />
  );
}

import { type RefObject, useEffect, useRef } from "react";
import type { LastAction, TypedBlade } from "./navigation/types";

const BLADES = "[data-blade]:not([hidden])";

/** Focus the blade, or collapsed strip, before (-1) or after (1) this one. */
export function focusAdjacentBlade(direction: -1 | 1): void {
  const blades = Array.from(document.querySelectorAll<HTMLElement>(BLADES));
  const current = document.activeElement?.closest<HTMLElement>(BLADES);
  const index = current ? blades.indexOf(current) : blades.length - 1;
  // From outside the blades (sidebar, header), go to the open one first.
  blades[
    current
      ? Math.max(0, Math.min(index + direction, blades.length - 1))
      : index
  ]?.focus();
}

/**
 * Moves the focus with the blades: into the one that opens, and back to the
 * control it was opened with once it closes.
 */
export function useBladeFocus(
  container: RefObject<HTMLElement | null>,
  stack: TypedBlade[],
  lastAction: LastAction,
): void {
  const previousStack = useRef(stack);
  const origins = useRef(new Map<string, HTMLElement>());
  // WebKit does not focus a clicked button: remember what was pressed.
  const pressed = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      pressed.current =
        (e.target as Element | null)?.closest<HTMLElement>(
          'button, a, [role="button"]',
        ) ?? null;
    };
    const onKeyDown = () => {
      pressed.current = null;
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, []);

  useEffect(() => {
    const before = previousStack.current;
    previousStack.current = stack;
    if (before === stack) return;

    const kept = new Set(stack.map((b) => b.id));
    const closed = before.find((b) => !kept.has(b.id));
    const opener = closed && origins.current.get(closed.id);
    const top = stack[stack.length - 1];

    if (lastAction === "push" || lastAction === "replace") {
      const origin =
        pressed.current ?? (document.activeElement as HTMLElement | null);
      if (origin) origins.current.set(top.id, origin);
    }
    for (const id of origins.current.keys())
      if (!kept.has(id)) origins.current.delete(id);
    if (lastAction === "reset" || lastAction === "init") return;

    // After the palette or a dialog has given the focus back.
    const frame = requestAnimationFrame(() => {
      if (document.querySelector('[aria-modal="true"]')) return;
      const active = document.activeElement;
      const pane = container.current?.querySelector<HTMLElement>(
        `[data-blade="${top.id}"]`,
      );
      // Picking the next item of a list must not take the focus from the list.
      if (lastAction === "replace" && active && active !== document.body)
        return;
      if (lastAction === "pop" && opener?.isConnected && opener.offsetParent)
        opener.focus({ preventScroll: true });
      else if (pane && !pane.contains(active))
        pane.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [container, stack, lastAction]);
}

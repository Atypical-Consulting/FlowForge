import { useSelector } from "@xstate/react";
import { motion } from "motion/react";
import { useLayoutEffect, useRef, useState } from "react";
import { BladeRenderer } from "./BladeRenderer";
import { BladeResizer } from "./BladeResizer";
import { BladeStrip } from "./BladeStrip";
import { BladeContext } from "./bladeContext";
import { useBladeRegistry } from "./bladeRegistry";
import { NavigationGuardDialog } from "./NavigationGuardDialog";
import { useNavigationActorRef } from "./navigation/context";
import {
  selectBladeStack,
  selectDirtyBladeIds,
  selectLastAction,
} from "./navigation/selectors";
import { useBladeFocus, useLostFocus } from "./useBladeFocus";

const STRIP_WIDTH = 40;
/** Below these, the parent of the open blade collapses to a strip too. */
const MIN_PARENT_WIDTH = 280;
const MIN_ACTIVE_WIDTH = 460;
const MAX_AUTO_PARENT_WIDTH = 460;

interface BladeContainerProps {
  /** Whether the open blade is expanded to the full width. */
  isFocusMode?: boolean;
  onToggleFocusMode?: () => void;
  /** Width of a blade while it is beside the one it opened, by blade type. */
  bladeWidths?: Record<string, number>;
  onBladeResize?: (bladeType: string, width: number | null) => void;
}

/**
 * The blade stack, from left to right: collapsed blades as strips, the parent
 * of the open blade when there is room for it, then the open blade.
 */
export function BladeContainer({
  isFocusMode,
  onToggleFocusMode,
  bladeWidths = {},
  onBladeResize,
}: BladeContainerProps = {}) {
  const actorRef = useNavigationActorRef();
  const bladeStack = useSelector(actorRef, selectBladeStack);
  const lastAction = useSelector(actorRef, selectLastAction);
  const dirtyBladeIds = useSelector(actorRef, selectDirtyBladeIds);
  const registrations = useBladeRegistry((s) => s.items);
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [previewWidth, setPreviewWidth] = useState<number | null>(null);
  useBladeFocus(containerRef, bladeStack, lastAction);
  useLostFocus(containerRef);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    setWidth(container.clientWidth);
    const observer = new ResizeObserver(() => setWidth(container.clientWidth));
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const last = bladeStack.length - 1;
  const activeBlade = bladeStack[last];
  const parent = bladeStack[last - 1];
  // Room for the parent and the open blade once the others are strips.
  const room = width - Math.max(0, last - 1) * STRIP_WIDTH;
  const isParentVisible =
    !!parent && !isFocusMode && room >= MIN_PARENT_WIDTH + MIN_ACTIVE_WIDTH;
  const maxParentWidth = room - MIN_ACTIVE_WIDTH;
  const parentWidth = Math.max(
    MIN_PARENT_WIDTH,
    Math.min(
      previewWidth ??
        bladeWidths[parent?.type] ??
        Math.min(room * 0.36, MAX_AUTO_PARENT_WIDTH),
      maxParentWidth,
    ),
  );
  const stripCount = isParentVisible ? last - 1 : last;
  const firstPane = Math.max(0, last - 1);

  return (
    <div ref={containerRef} className="flex h-full overflow-hidden">
      {/* Screen reader announcement for blade transitions */}
      <div aria-live="polite" className="sr-only">
        {lastAction === "push" && `Opened ${activeBlade.title}`}
        {lastAction === "pop" && `Returned to ${activeBlade.title}`}
        {lastAction === "replace" && `Switched to ${activeBlade.title}`}
        {lastAction === "reset" && `Navigated to ${activeBlade.title}`}
      </div>

      {stripCount > 0 && (
        <nav aria-label="Open blades" className="flex shrink-0">
          {bladeStack.slice(0, stripCount).map((blade, index) => (
            <BladeStrip
              key={blade.id}
              title={blade.title}
              icon={registrations.get(blade.type)?.icon}
              isDirty={!!dirtyBladeIds[blade.id]}
              onExpand={() => {
                if (isFocusMode) onToggleFocusMode?.();
                actorRef.send({ type: "POP_TO_INDEX", index });
              }}
            />
          ))}
        </nav>
      )}

      {/* One flat keyed list: a blade keeps its state (scroll, search, focus)
          when another opens beside it. Without room, the parent only hides, and
          so does an older blade while it holds unsaved input. */}
      {bladeStack.flatMap((blade, index) => {
        if (index < firstPane && !dirtyBladeIds[blade.id]) return [];
        const isParent = index < last;
        const isVisible = !isParent || (index === firstPane && isParentVisible);
        const key = `${blade.id}:${blade.type}`;
        const pane = (
          <motion.section
            key={key}
            data-blade={blade.id}
            tabIndex={-1}
            aria-label={blade.title}
            hidden={!isVisible}
            initial={
              lastAction === "push"
                ? { opacity: 0, x: 24 }
                : lastAction === "reset"
                  ? { opacity: 0 }
                  : false
            }
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.15, ease: "easeOut" }}
            className={`h-full min-w-0 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ctp-blue ${isParent ? "shrink-0" : "flex-1"}`}
            style={isParent ? { width: parentWidth } : undefined}
          >
            <BladeContext.Provider
              value={{ blade, index, child: bladeStack[index + 1] }}
            >
              <BladeRenderer
                blade={blade}
                goBack={() =>
                  actorRef.send(
                    isParent
                      ? { type: "POP_TO_INDEX", index: index - 1 }
                      : { type: "POP_BLADE" },
                  )
                }
                isFocusMode={isFocusMode}
                onToggleFocusMode={isParent ? undefined : onToggleFocusMode}
              />
            </BladeContext.Provider>
          </motion.section>
        );
        if (!isParent || !isVisible) return [pane];
        return [
          pane,
          <BladeResizer
            key={`resizer:${blade.id}`}
            title={blade.title}
            width={parentWidth}
            min={MIN_PARENT_WIDTH}
            max={maxParentWidth}
            onPreview={setPreviewWidth}
            onResize={(value) => onBladeResize?.(blade.type, value)}
          />,
        ];
      })}
      <NavigationGuardDialog />
    </div>
  );
}

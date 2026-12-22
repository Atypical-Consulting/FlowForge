import { Loader2 } from "lucide-react";
import { memo, useLayoutEffect, useRef } from "react";
import {
  type ToolbarAction,
  useToolbarActionShortcut,
} from "@/framework/extension-system/toolbarRegistry";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { ShortcutTooltip } from "../ui/ShortcutTooltip";
import { useToolbarActionState } from "./useToolbarActionState";

interface ToolbarButtonProps {
  action: ToolbarAction;
  tabIndex?: number;
}

/**
 * Individual toolbar action button: an icon, plus its text when the action
 * reports a status, and a ShortcutTooltip. Participates in roving tabindex via
 * `data-toolbar-item` attribute.
 */
export const ToolbarButton = memo(function ToolbarButton({
  action,
  tabIndex = 0,
}: ToolbarButtonProps) {
  const { status, loading, run } = useToolbarActionState(action);
  const Icon = action.icon;
  const buttonRef = useRef<HTMLButtonElement>(null);

  // A button that goes away with the focus ("Cancel", or one that no longer
  // fits) hands it to the one that takes its place.
  useLayoutEffect(() => {
    const button = buttonRef.current;
    const toolbar = button?.closest('[role="toolbar"]');
    const items = () =>
      Array.from(
        toolbar?.querySelectorAll<HTMLElement>("button[data-toolbar-item]") ??
          [],
      );
    return () => {
      if (!button || document.activeElement !== button) return;
      const index = items().indexOf(button);
      // Once the toolbar knows which buttons fit.
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return;
        const left = items();
        left[Math.min(index, left.length - 1)]?.focus();
      });
    };
  }, []);
  const shortcut = useToolbarActionShortcut(action);

  const badgeValue = action.badge?.() ?? null;
  const showBadge = badgeValue != null && badgeValue !== 0 && badgeValue !== "";

  return (
    <ShortcutTooltip shortcut={shortcut} label={status.tooltip ?? status.label}>
      <div className="relative">
        <Button
          ref={buttonRef}
          variant="ghost"
          size="sm"
          onClick={loading ? undefined : run}
          // Not `disabled`, which would take the focus away from the keyboard.
          aria-disabled={loading}
          aria-label={status.label}
          data-toolbar-item
          tabIndex={tabIndex}
          className={cn(
            loading && "cursor-default opacity-50",
            action.status && "gap-1.5 px-2 whitespace-nowrap",
            status.highlight && "text-ctp-blue hover:text-ctp-blue",
          )}
        >
          {loading ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Icon className="w-4 h-4" />
          )}
          {action.status && (
            <span className={status.highlight ? undefined : "max-xl:hidden"}>
              {status.label}
            </span>
          )}
        </Button>
        {showBadge && (
          <span className="absolute -top-1 -right-1 bg-ctp-blue text-ctp-base text-[10px] font-medium px-1 min-w-[16px] text-center rounded-full pointer-events-none">
            {badgeValue}
          </span>
        )}
      </div>
    </ShortcutTooltip>
  );
});

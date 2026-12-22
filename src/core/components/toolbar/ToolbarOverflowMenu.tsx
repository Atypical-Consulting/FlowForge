import { Loader2, MoreHorizontal } from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import {
  type ToolbarAction,
  useToolbarActionShortcut,
} from "@/framework/extension-system/toolbarRegistry";
import { formatShortcut } from "../../hooks/useKeyboardShortcuts";
import { cn } from "../../lib/utils";
import { useGitOpsStore } from "../../stores/domain/git-ops";
import { Button } from "../ui/button";
import { useToolbarActionState } from "./useToolbarActionState";

interface ToolbarOverflowMenuProps {
  actions: ToolbarAction[];
}

interface OverflowMenuItemProps {
  action: ToolbarAction;
  onSelect: () => void;
}

function OverflowMenuItem({ action, onSelect }: OverflowMenuItemProps) {
  const Icon = action.icon;
  const { status, loading, run } = useToolbarActionState(action);
  const shortcut = useToolbarActionShortcut(action);

  // A widget (theme switch, account badge) works by itself; its action does not.
  if (action.renderCustom) {
    return (
      <div className="flex items-center gap-2 px-3 py-1 text-sm text-ctp-subtext1">
        <Icon className="w-4 h-4 shrink-0" />
        <span className="flex-1 whitespace-nowrap">{action.label}</span>
        {action.renderCustom(action, 0)}
      </div>
    );
  }

  return (
    <button
      type="button"
      role="menuitem"
      disabled={loading}
      onClick={() => {
        run();
        onSelect();
      }}
      className="flex items-center gap-2 w-full px-3 py-1.5 text-sm text-ctp-subtext1 hover:bg-ctp-surface0 hover:text-ctp-text disabled:opacity-50 transition-colors"
    >
      {loading ? (
        <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
      ) : (
        <Icon className="w-4 h-4 shrink-0" />
      )}
      <span
        className={cn(
          "flex-1 text-left whitespace-nowrap",
          status.highlight && "font-medium text-ctp-blue",
        )}
      >
        {status.label}
      </span>
      {shortcut && (
        <span className="ml-8 shrink-0 whitespace-nowrap text-xs text-ctp-subtext0 font-mono">
          {formatShortcut(shortcut)}
        </span>
      )}
    </button>
  );
}

/**
 * Overflow dropdown showing actions that don't fit inline.
 *
 * The trigger is a plain "more" button: the number of collapsed actions is
 * layout trivia, not a notification, so it is not surfaced as a badge.
 * The trigger participates in roving tabindex via `data-toolbar-item` and is
 * tagged `data-toolbar-overflow-trigger` so overflow measurement can tell it
 * apart from real actions.
 */
export const ToolbarOverflowMenu = memo(function ToolbarOverflowMenu({
  actions: overflowed,
}: ToolbarOverflowMenuProps) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // Nothing overflows while the toolbar is measured, at each step of a push:
  // that must not take away the menu, or the focus, from under the user.
  const lastRef = useRef(overflowed);
  if (overflowed.length > 0) lastRef.current = overflowed;
  const isInUse =
    open ||
    (!!triggerRef.current && triggerRef.current === document.activeElement);
  const actions = isInUse ? lastRef.current : overflowed;

  // A push under way shows nowhere else once its button is in the menu
  const running = useGitOpsStore(() => {
    const action = actions.find((a) => a.isLoading?.());
    return action && (action.status?.().label ?? action.label);
  });
  const label = running ? `More actions (${running})` : "More actions";

  const toggle = useCallback(() => setOpen((prev) => !prev), []);
  const close = useCallback(() => setOpen(false), []);

  // Close on click outside
  useEffect(() => {
    if (!open) return;

    const handleClick = (e: MouseEvent) => {
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target as Node) &&
        triggerRef.current &&
        !triggerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [open]);

  useEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLElement>("button")?.focus();
  }, [open]);

  // Neither the toolbar's arrow keys nor the global Escape apply in the menu.
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!open) return;
    if (e.key === "Tab") return close();
    if (e.key === "Escape") {
      close();
      triggerRef.current?.focus();
    } else {
      const items = Array.from(
        menuRef.current?.querySelectorAll<HTMLElement>(
          "button:not(:disabled)",
        ) ?? [],
      );
      const current = items.indexOf(document.activeElement as HTMLElement);
      const target = {
        ArrowDown: (current + 1) % items.length,
        ArrowUp: (current <= 0 ? items.length : current) - 1,
        Home: 0,
        End: items.length - 1,
      }[e.key];
      if (target === undefined) return;
      items[target]?.focus();
    }
    e.preventDefault();
    e.stopPropagation();
  };

  if (actions.length === 0) return null;

  return (
    <div className="relative" onKeyDown={handleKeyDown}>
      <Button
        ref={triggerRef}
        variant="ghost"
        size="sm"
        onClick={toggle}
        aria-label={label}
        title={label}
        aria-haspopup="true"
        aria-expanded={open}
        data-toolbar-item
        data-toolbar-overflow-trigger
      >
        {running ? (
          <Loader2 className="w-4 h-4 animate-spin text-ctp-blue" />
        ) : (
          <MoreHorizontal className="w-4 h-4" />
        )}
      </Button>

      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="More actions"
          className="absolute right-0 top-full mt-1 max-h-[calc(100vh-4rem)] overflow-y-auto w-max min-w-48 rounded-md border border-ctp-surface0 bg-ctp-mantle/95 backdrop-blur-sm shadow-lg py-1 z-50"
        >
          {actions.map((action) => (
            <OverflowMenuItem
              key={action.id}
              action={action}
              onSelect={() => {
                close();
                triggerRef.current?.focus();
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
});

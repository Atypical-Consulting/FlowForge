import { type LucideIcon, Maximize2, Minimize2, X } from "lucide-react";
import type { ReactNode } from "react";

const BUTTON =
  "p-1.5 rounded text-ctp-subtext0 hover:bg-ctp-surface0 hover:text-ctp-text transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ctp-blue";

interface BladePanelProps {
  children: ReactNode;
  title: string;
  icon?: LucideIcon;
  /** Optional ReactNode rendered as the title instead of the plain string. */
  titleContent?: ReactNode;
  /** Optional trailing element rendered at the end of the title bar. */
  trailing?: ReactNode;
  onBack?: () => void;
  showBack?: boolean;
  /** Whether focus mode is currently active. */
  isFocusMode?: boolean;
  /** Expand the blade to the full width or restore it (also a double-click). */
  onToggleFocusMode?: () => void;
}

/** The header every blade has: what it shows, then expand and close. */
export function BladePanel({
  children,
  title,
  icon: Icon,
  titleContent,
  trailing,
  onBack,
  showBack,
  isFocusMode = false,
  onToggleFocusMode,
}: BladePanelProps) {
  const ExpandIcon = isFocusMode ? Minimize2 : Maximize2;
  const expandLabel = isFocusMode ? "Restore blade" : "Expand blade";
  return (
    <div className="flex flex-col h-full">
      <div
        className="h-10 pl-3 pr-1.5 flex items-center gap-2 border-b border-ctp-surface0 bg-ctp-crust shrink-0"
        onDoubleClick={(e) => {
          // Two quick clicks on a control of the bar are just that
          if ((e.target as Element).closest("button, a, input, select")) return;
          onToggleFocusMode?.();
        }}
      >
        {Icon && <Icon className="w-4 h-4 shrink-0 text-ctp-subtext0" />}
        {titleContent ?? (
          <span
            className="text-sm font-medium text-ctp-text truncate"
            title={title}
          >
            {title}
          </span>
        )}
        <div className="ml-auto flex items-center shrink-0">
          {trailing}
          {onToggleFocusMode && (
            <button
              type="button"
              onClick={onToggleFocusMode}
              className={BUTTON}
              aria-label={expandLabel}
              title={isFocusMode ? "Restore blade (Esc)" : expandLabel}
            >
              <ExpandIcon className="w-4 h-4" />
            </button>
          )}
          {showBack && (
            <button
              type="button"
              onClick={onBack}
              className={BUTTON}
              aria-label="Close blade"
              title={`Close ${title}`}
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

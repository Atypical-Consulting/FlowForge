import { Circle, type LucideIcon, PanelRight } from "lucide-react";
import { cn } from "../lib/utils";

interface BladeStripProps {
  title: string;
  icon?: LucideIcon;
  isDirty?: boolean;
  onExpand: () => void;
}

/** A collapsed blade: one step of the trail that leads to the open ones. */
export function BladeStrip({
  title,
  icon: Icon = PanelRight,
  isDirty,
  onExpand,
}: BladeStripProps) {
  const label = `Return to ${title}${isDirty ? " (unsaved changes)" : ""}`;
  return (
    <button
      type="button"
      data-blade
      onClick={onExpand}
      title={label}
      aria-label={label}
      className="group w-10 shrink-0 border-r border-ctp-surface0 bg-ctp-mantle hover:bg-ctp-surface0 transition-colors flex flex-col items-center py-3 gap-2 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ctp-blue"
    >
      <Icon className="w-4 h-4 shrink-0 text-ctp-subtext0 group-hover:text-ctp-text" />
      {isDirty && (
        <Circle className="w-2 h-2 fill-ctp-yellow text-ctp-yellow shrink-0" />
      )}
      <span
        className={cn(
          "min-h-0 truncate text-xs [writing-mode:vertical-rl]",
          isDirty
            ? "text-ctp-yellow"
            : "text-ctp-subtext0 group-hover:text-ctp-text",
        )}
      >
        {title}
      </span>
    </button>
  );
}

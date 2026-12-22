import {
  AlertTriangle,
  AlignJustify,
  ChevronLeft,
  ChevronRight,
  Code,
  Columns,
  Eye,
  FoldVertical,
  type LucideIcon,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  UnfoldVertical,
} from "lucide-react";
import { FileTypeIcon } from "@/core/components/icons/FileTypeIcon";
import { Button } from "@/core/components/ui/button";
import { cn } from "@/framework/lib/utils";
import type { FilePaneControls } from "../types";

const ICON_BUTTON =
  "p-1.5 rounded text-ctp-subtext0 hover:bg-ctp-surface0 hover:text-ctp-text transition-colors disabled:opacity-30 disabled:pointer-events-none";

interface DiffToolbarProps {
  /** How the diff is drawn; absent when there is none on screen. */
  view?: {
    inline: boolean;
    onToggleInline: () => void;
    collapseUnchanged: boolean;
    onToggleCollapse: () => void;
  };
  /** Only for Markdown: the rendered text instead of the diff. */
  preview?: { isShown: boolean; onToggle: () => void };
  /** Only beside the list of changes: the file, and what can be done with it. */
  pane?: FilePaneControls;
  isStagingPending?: boolean;
}

export function DiffToolbar({
  view,
  preview,
  pane,
  isStagingPending,
}: DiffToolbarProps) {
  const inlineLabel = view?.inline ? "Side-by-side" : "Inline";
  const collapseLabel = view?.collapseUnchanged ? "Show all" : "Collapse";
  return (
    <div
      role="toolbar"
      aria-label="Diff viewer controls"
      className="@container shrink-0 border-b border-ctp-surface0 bg-ctp-crust"
    >
      <div className="flex min-h-10 flex-wrap items-center gap-x-1 px-2 py-1">
        {pane && <FilePath path={pane.filePath} />}

        {pane?.onResolveConflict && (
          <button
            type="button"
            onClick={pane.onResolveConflict}
            className="flex items-center gap-1.5 px-2 py-0.5 text-xs rounded border border-ctp-red/40 bg-ctp-red/10 text-ctp-red hover:bg-ctp-red/20 transition-colors shrink-0"
            title="Resolve this file's merge conflict side by side"
            aria-label="Open conflict resolver"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Open conflict resolver
          </button>
        )}

        {pane?.onToggleStage && (
          <Button
            variant="ghost"
            size="sm"
            onClick={pane.onToggleStage}
            disabled={isStagingPending}
            title={pane.staged ? "Unstage file (Space)" : "Stage file (Space)"}
            className={cn(
              "h-7 gap-1 px-2 text-xs whitespace-nowrap",
              pane.staged
                ? "text-ctp-peach hover:text-ctp-peach"
                : "text-ctp-green hover:text-ctp-green",
            )}
          >
            {pane.staged ? (
              <Minus className="w-3.5 h-3.5" />
            ) : (
              <Plus className="w-3.5 h-3.5" />
            )}
            {pane.staged ? "Unstage file" : "Stage file"}
          </Button>
        )}

        {preview && (
          <div className="flex bg-ctp-surface0 rounded p-0.5">
            <PreviewTab
              icon={Code}
              label="Diff"
              title="Show diff"
              isActive={!preview.isShown}
              onSelect={preview.onToggle}
            />
            <PreviewTab
              icon={Eye}
              label="Preview"
              title="Show rendered preview"
              isActive={preview.isShown}
              onSelect={preview.onToggle}
            />
          </div>
        )}

        {view && (
          <>
            <ViewButton
              icon={view.inline ? Columns : AlignJustify}
              label={inlineLabel}
              title={
                view.inline ? "Switch to side-by-side" : "Switch to inline"
              }
              onClick={view.onToggleInline}
            />
            <ViewButton
              icon={view.collapseUnchanged ? UnfoldVertical : FoldVertical}
              label={collapseLabel}
              title={
                view.collapseUnchanged
                  ? "Show all lines"
                  : "Collapse unchanged regions"
              }
              onClick={view.onToggleCollapse}
            />
          </>
        )}

        {pane && (
          <div className="flex items-center">
            <button
              type="button"
              disabled={pane.index <= 0}
              onClick={() => pane.onNavigate("prev")}
              className={ICON_BUTTON}
              title="Previous file (Alt+↑)"
              aria-label="Previous file"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-xs text-ctp-subtext0 tabular-nums whitespace-nowrap">
              {pane.index + 1} / {pane.total}
            </span>
            <button
              type="button"
              disabled={pane.index >= pane.total - 1}
              onClick={() => pane.onNavigate("next")}
              className={ICON_BUTTON}
              title="Next file (Alt+↓)"
              aria-label="Next file"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={pane.onToggleExpand}
              className={ICON_BUTTON}
              title={
                pane.isExpanded ? "Restore diff (Esc)" : "Expand diff (Enter)"
              }
              aria-label={pane.isExpanded ? "Restore diff" : "Expand diff"}
            >
              {pane.isExpanded ? (
                <Minimize2 className="w-4 h-4" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** The folder gives way before the name does; the tooltip has it all. */
function FilePath({ path }: { path: string }) {
  const nameStart = path.lastIndexOf("/") + 1;
  return (
    <span className="flex min-w-32 flex-1 items-center text-sm" title={path}>
      <FileTypeIcon path={path} className="mr-2 w-4 h-4 shrink-0" />
      <span className="shrink-[999] truncate @max-[30rem]:hidden text-ctp-subtext0">
        {path.slice(0, nameStart)}
      </span>
      <span className="truncate font-semibold text-ctp-text">
        {path.slice(nameStart)}
      </span>
    </span>
  );
}

interface ViewButtonProps {
  icon: LucideIcon;
  label: string;
  title: string;
  onClick: () => void;
}

/** Only its icon where the toolbar is narrow. */
function ViewButton({ icon: Icon, label, title, onClick }: ViewButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={label}
      className={cn(ICON_BUTTON, "flex items-center gap-1.5 text-xs")}
    >
      <Icon className="w-4 h-4" />
      <span className="@max-[44rem]:hidden">{label}</span>
    </button>
  );
}

interface PreviewTabProps {
  icon: LucideIcon;
  label: string;
  title: string;
  isActive: boolean;
  onSelect: () => void;
}

function PreviewTab({
  icon: Icon,
  label,
  title,
  isActive,
  onSelect,
}: PreviewTabProps) {
  return (
    <button
      type="button"
      onClick={() => !isActive && onSelect()}
      aria-label={label}
      aria-pressed={isActive}
      title={title}
      className={cn(
        "flex items-center gap-1 px-2 py-0.5 rounded text-xs transition-colors",
        isActive
          ? "bg-ctp-surface1 text-ctp-text"
          : "text-ctp-subtext0 hover:text-ctp-text",
      )}
    >
      <Icon className="w-3.5 h-3.5" />
      <span className="@max-[44rem]:hidden">{label}</span>
    </button>
  );
}

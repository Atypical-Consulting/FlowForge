import { AlertTriangle, Minus, Plus } from "lucide-react";
import { useEffect, useRef } from "react";
import type { FileChange, FileStatus } from "../../../../bindings";
import { FileTypeIcon } from "../../../components/icons/FileTypeIcon";
import { cn } from "../../../lib/utils";
import { useUIStore as useStagingStore } from "../../../stores/domain/ui-state";
import { useStagingActions } from "../hooks/useStagingActions";

interface FileItemProps {
  file: FileChange;
  section: "staged" | "unstaged" | "untracked";
  depth?: number;
  showFilenameOnly?: boolean;
  checked?: boolean;
  onCheckChange?: (path: string, checked: boolean) => void;
  isPartiallyStaged?: boolean;
}

function getStatusDot(status: FileStatus): { color: string; title: string } {
  if (status === "added") return { color: "bg-ctp-green", title: "Added" };
  if (status === "deleted") return { color: "bg-ctp-red", title: "Deleted" };
  if (status === "modified")
    return { color: "bg-ctp-yellow", title: "Modified" };
  if (status === "untracked")
    return { color: "bg-ctp-blue", title: "Untracked" };
  if (status === "conflicted")
    return { color: "bg-ctp-red", title: "Conflicted" };
  if (typeof status === "object" && "renamed" in status) {
    return { color: "bg-ctp-mauve", title: "Renamed" };
  }
  return { color: "bg-ctp-overlay0", title: "Unknown" };
}

export function FileItem({
  file,
  section,
  depth = 0,
  showFilenameOnly = false,
  checked,
  onCheckChange,
  isPartiallyStaged = false,
}: FileItemProps) {
  const { stageFiles, unstageFiles } = useStagingActions();
  const { stagingSelectedFile, stagingSelectedSection, selectFile } =
    useStagingStore();
  const isSelected =
    stagingSelectedFile?.path === file.path &&
    stagingSelectedSection === section;
  const itemRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLButtonElement>(null);

  // Scroll into view when programmatically selected (keyboard navigation)
  useEffect(() => {
    if (isSelected) {
      itemRef.current?.scrollIntoView({ block: "nearest" });
      // From row to row, the focus goes along.
      if (document.activeElement?.hasAttribute("data-file-row"))
        nameRef.current?.focus({ preventScroll: true });
    }
  }, [isSelected]);

  const statusDot = getStatusDot(file.status);
  const displayName = showFilenameOnly
    ? file.path.split("/").pop() || file.path
    : file.path;

  const handleAction = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (section === "staged") {
      unstageFiles([file]);
    } else {
      stageFiles([file]);
    }
  };

  const handleSelect = () => {
    selectFile(file, section);
  };

  return (
    <div
      ref={itemRef}
      onClick={handleSelect}
      className={cn(
        "flex items-center cursor-pointer group",
        "hover:bg-ctp-surface0/50 transition-colors",
        showFilenameOnly ? "gap-1 px-2 py-1" : "gap-2 px-3 py-1.5",
        isSelected && "bg-ctp-blue/20 border-l-2 border-ctp-blue",
      )}
    >
      {onCheckChange !== undefined && (
        <input
          type="checkbox"
          checked={checked ?? false}
          onChange={(e) => {
            e.stopPropagation();
            onCheckChange(file.path, e.target.checked);
          }}
          onClick={(e) => e.stopPropagation()}
          className="shrink-0 w-3.5 h-3.5 accent-ctp-blue rounded cursor-pointer"
          aria-label={`Select ${file.path}`}
        />
      )}
      <div className="relative shrink-0">
        <FileTypeIcon path={file.path} className="w-4 h-4" />
        {file.status === "conflicted" ? (
          <span title="Conflicted">
            <AlertTriangle className="absolute -bottom-0.5 -right-1 w-3 h-3 text-ctp-red" />
          </span>
        ) : (
          <span
            className={cn(
              "absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border border-ctp-mantle",
              statusDot.color,
            )}
            title={statusDot.title}
          />
        )}
        {isPartiallyStaged && (
          <span
            className="absolute -top-0.5 -left-0.5 w-2.5 h-2.5"
            title="Partially staged"
            aria-label="File is partially staged"
          >
            <svg viewBox="0 0 10 10" className="w-full h-full">
              <circle
                cx="5"
                cy="5"
                r="4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                className="text-ctp-yellow"
              />
              <path
                d="M5 1 A4 4 0 0 1 5 9"
                fill="currentColor"
                className="text-ctp-yellow"
              />
            </svg>
          </span>
        )}
      </div>
      {/* For the keyboard and screen readers; a click bubbles to the row. */}
      <button
        ref={nameRef}
        type="button"
        data-file-row
        onFocus={handleSelect}
        aria-current={isSelected}
        className="min-w-0 flex-1 truncate text-left text-sm text-ctp-text cursor-pointer"
      >
        {displayName}
      </button>
      {file.additions !== null && file.deletions !== null && (
        <span className="text-xs text-ctp-overlay0">
          <span className="text-ctp-green">+{file.additions}</span>{" "}
          <span className="text-ctp-red">-{file.deletions}</span>
        </span>
      )}
      <button
        type="button"
        onClick={handleAction}
        className={cn(
          "shrink-0 p-1 rounded text-ctp-overlay2 transition-colors",
          section === "staged"
            ? "group-hover:text-ctp-red hover:bg-ctp-red/20"
            : "group-hover:text-ctp-green hover:bg-ctp-green/20",
        )}
        title={section === "staged" ? "Unstage file" : "Stage file"}
        aria-label={`${section === "staged" ? "Unstage" : "Stage"} ${file.path}`}
      >
        {section === "staged" ? (
          <Minus className="w-3.5 h-3.5" />
        ) : (
          <Plus className="w-3.5 h-3.5" />
        )}
      </button>
    </div>
  );
}

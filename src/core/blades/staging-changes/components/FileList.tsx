import { ChevronDown, ChevronRight } from "lucide-react";
import { useCallback, useState } from "react";
import type { FileChange } from "../../../../bindings";
import { FileItem } from "./FileItem";
import { chunksOf, LazyRows } from "./LazyRows";

interface FileListProps {
  title: string;
  files: FileChange[];
  section: "staged" | "unstaged" | "untracked";
  defaultExpanded?: boolean;
  /** What the button of the header says: it takes every file of the list. */
  actionLabel: string;
  /** Stages, or unstages in the staged section, the given files */
  onAction: (files: FileChange[]) => void;
  partiallyStagedPaths?: Set<string>;
}

export function FileList({
  title,
  files,
  section,
  defaultExpanded = true,
  actionLabel,
  onAction,
  partiallyStagedPaths,
}: FileListProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());

  const handleCheckChange = useCallback((path: string, checked: boolean) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (checked) {
        next.add(path);
      } else {
        next.delete(path);
      }
      return next;
    });
  }, []);

  // Ticked files may have been staged, reverted or filtered out since.
  const selected = files.filter((f) => selectedPaths.has(f.path));

  const handleSelectAll = useCallback(() => {
    if (selected.length === files.length) {
      setSelectedPaths(new Set());
    } else {
      setSelectedPaths(new Set(files.map((f) => f.path)));
    }
  }, [selected.length, files]);

  const handleBulkAction = useCallback(() => {
    onAction(selected);
    setSelectedPaths(new Set());
  }, [selected, onAction]);

  if (files.length === 0) return null;

  const allSelected = selected.length === files.length;
  const someSelected = selected.length > 0;

  return (
    <div className="mb-2">
      <div className="flex items-center gap-2 pr-3 hover:bg-ctp-surface0/30">
        <button
          type="button"
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-2 py-2 pl-3 cursor-pointer text-left"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? (
            <ChevronDown className="w-4 h-4 text-ctp-overlay1" />
          ) : (
            <ChevronRight className="w-4 h-4 text-ctp-overlay1" />
          )}
          <span className="text-sm font-medium text-ctp-subtext1">{title}</span>
          <span className="text-xs text-ctp-overlay0 bg-ctp-surface0 px-1.5 py-0.5 rounded">
            {files.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onAction(files)}
          className="text-xs text-ctp-subtext0 hover:text-ctp-text"
          title={`${actionLabel} files`}
        >
          {actionLabel}
        </button>
      </div>

      {expanded && (
        <div className="border-l border-ctp-surface0 ml-3">
          {/* Select all + bulk action bar */}
          <div className="flex items-center gap-2 px-3 py-1 border-b border-ctp-surface0/50">
            <input
              type="checkbox"
              checked={allSelected}
              ref={(el) => {
                if (el) el.indeterminate = someSelected && !allSelected;
              }}
              onChange={handleSelectAll}
              className="shrink-0 w-3.5 h-3.5 accent-ctp-blue rounded cursor-pointer"
              aria-label={allSelected ? "Deselect all" : "Select all"}
            />
            <span className="text-xs text-ctp-overlay0">
              {allSelected ? "Deselect all" : "Select all"}
            </span>
            {someSelected && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleBulkAction();
                }}
                className={`ml-auto text-xs font-medium px-2 py-0.5 rounded transition-colors ${
                  section === "staged"
                    ? "bg-ctp-red/15 text-ctp-red hover:bg-ctp-red/25"
                    : "bg-ctp-green/15 text-ctp-green hover:bg-ctp-green/25"
                }`}
              >
                {section === "staged"
                  ? `Unstage selected (${selected.length})`
                  : `Stage selected (${selected.length})`}
              </button>
            )}
          </div>
          {chunksOf(files).map((chunk, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a chunk is a position in the list
            <LazyRows key={i} files={chunk} rowHeight={32}>
              {() =>
                chunk.map((file) => (
                  <FileItem
                    key={file.path}
                    file={file}
                    section={section}
                    checked={selectedPaths.has(file.path)}
                    onCheckChange={handleCheckChange}
                    isPartiallyStaged={partiallyStagedPaths?.has(file.path)}
                  />
                ))
              }
            </LazyRows>
          ))}
        </div>
      )}
    </div>
  );
}

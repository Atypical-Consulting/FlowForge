import { useQuery } from "@tanstack/react-query";
import { FolderOpen } from "lucide-react";
import { forwardRef, useCallback, useEffect, useRef, useState } from "react";
import { useBlade } from "@/framework/layout/bladeContext";
import { getBladeRegistration } from "@/framework/layout/bladeRegistry";
import type { RepoFileEntry } from "../../../bindings";
import { commands } from "../../../bindings";
import { BladeContentEmpty } from "../../../core/blades/_shared/BladeContentEmpty";
import { BladeContentError } from "../../../core/blades/_shared/BladeContentError";
import { BladeContentLoading } from "../../../core/blades/_shared/BladeContentLoading";
import {
  chunksOf,
  LazyRows,
  ROWS_PER_CHUNK,
} from "../../../core/blades/_shared/LazyRows";
import { FileTypeIcon } from "../../../core/components/icons/FileTypeIcon";
import { useBladeNavigation } from "../../../core/hooks/useBladeNavigation";
import { bladeTypeForFile } from "../../../core/lib/fileDispatch";
import { orThrow } from "../../../core/lib/orThrow";
import { useGitOpsStore } from "../../../core/stores/domain/git-ops";
import { formatBytes } from "../lib/formatBytes";

const ROW_HEIGHT = 32;

interface RepoBrowserBladeProps {
  path?: string;
}

export function RepoBrowserBlade({ path = "" }: RepoBrowserBladeProps) {
  const { pushBlade, replaceBlade } = useBladeNavigation();
  const repoPath = useGitOpsStore((s) => s.repoStatus?.repoPath);
  const openPath = useBlade()?.child?.props as
    | { filePath?: string }
    | undefined;
  const [focusedIndex, setFocusedIndex] = useState(0);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const {
    data: entries,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: ["repoFiles", repoPath, path],
    queryFn: () => orThrow(commands.listRepoFiles(path)),
    // Commits and checkouts change the tree: always re-read on mount
    staleTime: 0,
  });

  // Focus the current item when it changes and once the directory has loaded
  // biome-ignore lint/correctness/useExhaustiveDependencies: isLoading is the trigger, the rows only exist after it
  useEffect(() => {
    itemRefs.current[focusedIndex]?.focus();
  }, [focusedIndex, isLoading]);

  const navigateToDirectory = useCallback(
    (dirPath: string) => {
      replaceBlade({
        type: "repo-browser",
        title: dirPath.split("/").pop() || "Repository Browser",
        props: { path: dirPath },
      });
    },
    [replaceBlade],
  );

  const openFile = useCallback(
    (entry: RepoFileEntry) => {
      if (entry.isDir) {
        navigateToDirectory(entry.path);
        return;
      }

      const dispatched = bladeTypeForFile(entry.path, "browse");
      const title = entry.name;
      // Fall back to viewer-plaintext if the dispatched blade type is not registered
      // (e.g., content-viewers extension is disabled)
      const bladeType = getBladeRegistration(dispatched)
        ? dispatched
        : "viewer-plaintext";
      pushBlade({ type: bladeType, title, props: { filePath: entry.path } });
    },
    [pushBlade, navigateToDirectory],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (!entries || entries.length === 0) return;

      switch (e.key) {
        case "ArrowDown":
          e.preventDefault();
          setFocusedIndex((i) => Math.min(i + 1, entries.length - 1));
          break;
        case "ArrowUp":
          e.preventDefault();
          setFocusedIndex((i) => Math.max(i - 1, 0));
          break;
        case "Home":
          e.preventDefault();
          setFocusedIndex(0);
          break;
        case "End":
          e.preventDefault();
          setFocusedIndex(entries.length - 1);
          break;
        case "Enter":
        case " ":
          e.preventDefault();
          if (entries[focusedIndex]) {
            openFile(entries[focusedIndex]);
          }
          break;
        case "Backspace":
          e.preventDefault();
          if (path) {
            const parentPath = path.includes("/")
              ? path.substring(0, path.lastIndexOf("/"))
              : "";
            navigateToDirectory(parentPath);
          }
          break;
      }
    },
    [entries, focusedIndex, openFile, path, navigateToDirectory],
  );

  if (isLoading) {
    return <BladeContentLoading />;
  }

  if (error) {
    return (
      <BladeContentError
        message="Could not load repository contents"
        detail={error instanceof Error ? error.message : String(error)}
        onRetry={() => refetch()}
      />
    );
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden h-full">
      {!entries || entries.length === 0 ? (
        <BladeContentEmpty
          icon={FolderOpen}
          message="This directory is empty"
        />
      ) : (
        <div
          role="listbox"
          aria-label={`Files in ${path || "repository root"}`}
          className="flex-1 overflow-y-auto"
          onKeyDown={handleKeyDown}
          tabIndex={0}
        >
          {chunksOf(entries).map((chunk, i) => {
            const start = i * ROWS_PER_CHUNK;
            return (
              <LazyRows
                key={start}
                height={chunk.length * ROW_HEIGHT}
                isNeeded={
                  focusedIndex >= start && focusedIndex < start + ROWS_PER_CHUNK
                }
              >
                {() =>
                  chunk.map((entry, j) => {
                    const index = start + j;
                    return (
                      <FileRow
                        key={entry.path}
                        entry={entry}
                        isFocused={index === focusedIndex}
                        isOpen={entry.path === openPath?.filePath}
                        onClick={() => openFile(entry)}
                        onFocus={() => setFocusedIndex(index)}
                        ref={(el) => {
                          itemRefs.current[index] = el;
                        }}
                      />
                    );
                  })
                }
              </LazyRows>
            );
          })}
        </div>
      )}
    </div>
  );
}

// --- FileRow ---

interface FileRowProps {
  entry: RepoFileEntry;
  isFocused: boolean;
  isOpen: boolean;
  onClick: () => void;
  onFocus: () => void;
}

const FileRow = forwardRef<HTMLButtonElement, FileRowProps>(function FileRow(
  { entry, isFocused, isOpen, onClick, onFocus },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      role="option"
      aria-selected={isOpen}
      onClick={onClick}
      onFocus={onFocus}
      tabIndex={isFocused ? 0 : -1}
      className={`
          w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-sm
          hover:bg-ctp-surface0/50 transition-colors
          focus:bg-ctp-surface0/50 focus:outline-none focus:ring-1 focus:ring-ctp-blue focus:ring-inset
          ${isOpen ? "bg-ctp-blue/20" : isFocused ? "bg-ctp-surface0/30" : ""}
        `}
    >
      <FileTypeIcon path={entry.name} isDirectory={entry.isDir} />
      <span className="flex-1 truncate text-ctp-text">
        {entry.name}
        {entry.isDir && <span className="text-ctp-overlay0">/</span>}
      </span>
      {!entry.isDir && entry.size > 0 && (
        <span className="text-xs text-ctp-overlay0 tabular-nums shrink-0">
          {formatBytes(entry.size)}
        </span>
      )}
    </button>
  );
});

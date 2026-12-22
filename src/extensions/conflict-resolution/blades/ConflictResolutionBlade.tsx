import {
  AlertTriangle,
  Check,
  GitMerge,
  Loader2,
  RotateCcw,
} from "lucide-react";
import { useCallback, useEffect } from "react";
import {
  ResizablePanel,
  ResizablePanelLayout,
  ResizeHandle,
} from "@/framework/layout/ResizablePanelLayout";
import type { ConflictSide } from "../../../bindings";
import { BladeContentError } from "../../../core/blades/_shared/BladeContentError";
import { useConflictFiles } from "../hooks/useConflictQuery";
import { useConflictStore } from "../store";
import type { ConflictFile } from "../types";
import { ConflictDiffView } from "./components/ConflictDiffView";
import { ConflictFileList } from "./components/ConflictFileList";
import { ConflictHunkActions } from "./components/ConflictHunkActions";
import { ConflictResultEditor } from "./components/ConflictResultEditor";

const EXT_LANGUAGE_MAP: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  js: "javascript",
  jsx: "javascript",
  rs: "rust",
  py: "python",
  rb: "ruby",
  go: "go",
  java: "java",
  kt: "kotlin",
  swift: "swift",
  cs: "csharp",
  css: "css",
  scss: "scss",
  html: "html",
  json: "json",
  yaml: "yaml",
  yml: "yaml",
  md: "markdown",
  toml: "toml",
  xml: "xml",
  sql: "sql",
  sh: "shell",
  bash: "shell",
};

function getLanguageFromPath(filePath: string): string {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  return EXT_LANGUAGE_MAP[ext] ?? "plaintext";
}

/** What can be done with a file whose text cannot be merged. */
function sidesOf(file: ConflictFile): { side: ConflictSide; label: string }[] {
  if (!file.oursFullContent && !file.theirsFullContent) {
    return [{ side: "ours", label: "Delete the file" }];
  }
  const label = (side: ConflictSide, branch: string) =>
    file.deletedBy === side
      ? `Delete the file, as ${branch} did`
      : `Use the version of ${branch}`;
  return [
    { side: "ours", label: label("ours", file.oursName) },
    { side: "theirs", label: label("theirs", file.theirsName) },
  ];
}

interface ConflictResolutionBladeProps {
  filePath?: string;
}

export function ConflictResolutionBlade({
  filePath,
}: ConflictResolutionBladeProps) {
  const {
    files,
    activeFilePath,
    loadingPath,
    listError,
    openConflictFile,
    resolveHunk,
    undoHunkResolution,
    updateResultContent,
    resetFile,
    markFileResolved,
    takeSide,
    isFileFullyResolved,
  } = useConflictStore();

  const { isLoading: isLoadingFiles, refetch } = useConflictFiles();

  // Open the file the blade was launched for (staging blade, merge dialog).
  // The store skips the fetch when the file is already loaded, so this can
  // never discard resolution progress.
  useEffect(() => {
    if (filePath) {
      void openConflictFile(filePath);
    }
  }, [filePath, openConflictFile]);

  const handleSelectFile = useCallback(
    (path: string) => {
      void openConflictFile(path);
    },
    [openConflictFile],
  );

  const handleMarkResolved = useCallback(
    (path: string) => {
      void markFileResolved(path);
    },
    [markFileResolved],
  );

  const handleResolveHunk = useCallback(
    (hunkId: string, choice: "ours" | "theirs" | "both" | "custom") => {
      if (activeFilePath) {
        resolveHunk(activeFilePath, hunkId, choice);
      }
    },
    [activeFilePath, resolveHunk],
  );

  const handleUndo = useCallback(() => {
    if (activeFilePath) {
      undoHunkResolution(activeFilePath);
    }
  }, [activeFilePath, undoHunkResolution]);

  const handleResultChange = useCallback(
    (value: string) => {
      if (activeFilePath) {
        updateResultContent(activeFilePath, value);
      }
    },
    [activeFilePath, updateResultContent],
  );

  const handleReset = useCallback(() => {
    if (activeFilePath) {
      resetFile(activeFilePath);
    }
  }, [activeFilePath, resetFile]);

  const handleResolve = useCallback(() => {
    if (activeFilePath) {
      void markFileResolved(activeFilePath);
    }
  }, [activeFilePath, markFileResolved]);

  const handleRetryLoad = useCallback(() => {
    if (activeFilePath) {
      void openConflictFile(activeFilePath);
    }
  }, [activeFilePath, openConflictFile]);

  const activeFile = activeFilePath ? files.get(activeFilePath) : undefined;
  const isLoadingContent =
    activeFilePath !== null && loadingPath === activeFilePath;
  const canResolve = activeFilePath
    ? isFileFullyResolved(activeFilePath)
    : false;
  const language = activeFilePath
    ? getLanguageFromPath(activeFilePath)
    : "plaintext";

  // Loading state
  if (isLoadingFiles && files.size === 0) {
    return (
      <div className="flex-1 flex items-center justify-center bg-ctp-mantle">
        <Loader2 className="w-5 h-5 animate-spin text-ctp-overlay1" />
      </div>
    );
  }

  if (listError && files.size === 0) {
    return (
      <BladeContentError
        message="Could not list the conflicts"
        detail={listError}
        onRetry={() => refetch()}
      />
    );
  }

  // Empty state — no conflicts
  if (files.size === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 bg-ctp-mantle text-ctp-subtext0">
        <GitMerge className="w-10 h-10 text-ctp-overlay0" />
        <p className="text-sm font-medium">No merge conflicts detected</p>
        <p className="text-xs text-ctp-overlay0">
          Conflicts will appear here during a merge operation
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden h-full">
      <ResizablePanelLayout
        autoSaveId="conflict-resolution-layout"
        direction="horizontal"
      >
        {/* File list sidebar */}
        <ResizablePanel id="conflict-files" defaultSize={22} minSize={15}>
          <ConflictFileList
            files={files}
            activeFilePath={activeFilePath}
            onSelectFile={handleSelectFile}
            onMarkResolved={handleMarkResolved}
          />
        </ResizablePanel>

        <ResizeHandle />

        {/* Editor area */}
        <ResizablePanel id="conflict-editor" defaultSize={78} minSize={40}>
          {!activeFile ? (
            <div className="flex items-center justify-center h-full text-ctp-subtext0 text-sm">
              Select a conflicted file to begin resolving
            </div>
          ) : isLoadingContent ? (
            <div className="flex items-center justify-center h-full">
              <Loader2 className="w-5 h-5 animate-spin text-ctp-overlay1" />
            </div>
          ) : !activeFile.loaded ? (
            <div className="flex flex-col items-center justify-center gap-3 h-full text-ctp-subtext0 text-sm">
              <AlertTriangle className="w-6 h-6 text-ctp-red" />
              <p>Could not load the conflict content for {activeFile.path}</p>
              <button
                type="button"
                onClick={handleRetryLoad}
                className="px-3 py-1.5 text-xs rounded border border-ctp-surface1 text-ctp-subtext0 hover:bg-ctp-surface0 transition-colors"
              >
                Retry
              </button>
            </div>
          ) : activeFile.blocked ? (
            <div className="flex flex-col items-center justify-center gap-3 h-full px-6 text-center text-ctp-subtext0 text-sm">
              <AlertTriangle className="w-6 h-6 text-ctp-yellow" />
              <p>{activeFile.path}</p>
              <p>{activeFile.blocked}</p>
              <div className="flex flex-wrap justify-center gap-2">
                {sidesOf(activeFile).map(({ side, label }) => (
                  <button
                    key={side}
                    type="button"
                    onClick={() => void takeSide(activeFile.path, side)}
                    className="px-3 py-1.5 text-xs rounded border border-ctp-surface1 text-ctp-text hover:bg-ctp-surface0 transition-colors"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            // A low window scrolls: both editors need some lines
            <div className="h-full overflow-y-auto">
              <div className="h-full min-h-128">
                <ResizablePanelLayout
                  autoSaveId="conflict-editor-split"
                  direction="vertical"
                >
                  {/* Diff view: ours vs theirs */}
                  <ResizablePanel
                    id="conflict-diff"
                    defaultSize={45}
                    minSize={20}
                  >
                    <ConflictDiffView
                      oursContent={activeFile.oursFullContent}
                      theirsContent={activeFile.theirsFullContent}
                      language={language}
                      oursName={
                        activeFile.deletedBy === "ours"
                          ? `${activeFile.oursName} (deleted)`
                          : activeFile.oursName
                      }
                      theirsName={
                        activeFile.deletedBy === "theirs"
                          ? `${activeFile.theirsName} (deleted)`
                          : activeFile.theirsName
                      }
                    />
                  </ResizablePanel>

                  <ResizeHandle className="h-1 w-full cursor-row-resize" />

                  {/* Result editor with hunk actions */}
                  <ResizablePanel
                    id="conflict-result"
                    defaultSize={55}
                    minSize={20}
                  >
                    <div className="flex flex-col h-full">
                      {/* Hunk actions bar */}
                      <ConflictHunkActions
                        hunks={activeFile.hunks}
                        filePath={activeFile.path}
                        onResolveHunk={handleResolveHunk}
                        onUndo={handleUndo}
                        undoAvailable={activeFile.undoStack.length > 0}
                      />

                      {/* Result editor */}
                      <ConflictResultEditor
                        // One undo history per file.
                        key={activeFile.path}
                        content={activeFile.resultContent}
                        language={language}
                        onChange={handleResultChange}
                      />

                      {/* Bottom toolbar */}
                      <div className="flex items-center justify-end gap-2 px-3 py-2 border-t border-ctp-surface0 bg-ctp-mantle">
                        <button
                          type="button"
                          onClick={handleReset}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded border border-ctp-surface1 text-ctp-subtext0 hover:bg-ctp-surface0 transition-colors"
                          aria-label="Reset file to original conflicted state"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Reset File
                        </button>
                        <button
                          type="button"
                          onClick={handleResolve}
                          disabled={!canResolve}
                          title={
                            canResolve
                              ? "Write the result to disk and stage the file"
                              : "Choose a side or edit the result for every conflict first"
                          }
                          className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded font-medium transition-colors bg-ctp-green text-ctp-base hover:bg-ctp-green/80 disabled:opacity-40 disabled:cursor-not-allowed"
                          aria-label="Mark file as resolved and stage it"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Mark as Resolved
                        </button>
                      </div>
                    </div>
                  </ResizablePanel>
                </ResizablePanelLayout>
              </div>
            </div>
          )}
        </ResizablePanel>
      </ResizablePanelLayout>
    </div>
  );
}

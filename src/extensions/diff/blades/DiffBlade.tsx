import { Loader2 } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { BladeContentError } from "../../../core/blades/_shared/BladeContentError";
import { getErrorMessage } from "../../../core/lib/errors";
import { DiffContent } from "./components/DiffContent";
import { DiffMarkdownPreview } from "./components/DiffMarkdownPreview";
import { DiffToolbar } from "./components/DiffToolbar";
import { StagingDiffNavigation } from "./components/StagingDiffNavigation";
import { useDiffPreferences } from "./hooks/useDiffPreferences";
import { useDiffQuery } from "./hooks/useDiffQuery";
import { useHunkStaging } from "./hooks/useHunkStaging";
import { useLineStaging } from "./hooks/useLineStaging";
import type { DiffSource } from "./types";

interface DiffBladeProps {
  source: DiffSource;
}

export function DiffBlade({ source }: DiffBladeProps) {
  const {
    viewMode,
    collapseUnchanged,
    setDiffViewMode,
    setDiffCollapseUnchanged,
  } = useDiffPreferences();
  const inline = viewMode === "inline";

  const [showPreview, setShowPreview] = useState(false);
  const isMarkdown =
    source.filePath.toLowerCase().endsWith(".md") ||
    source.filePath.toLowerCase().endsWith(".mdx");

  const { data: result, isLoading, error, refetch } = useDiffQuery(source);

  const isStagingMode = source.mode === "staging";

  const {
    hunks,
    hunksError,
    toggleHunk,
    stageHunks,
    unstageHunks,
    isOperationPending: isHunkStagingPending,
  } = useHunkStaging({
    filePath: source.filePath,
    staged: isStagingMode ? source.staged : false,
    enabled: isStagingMode,
  });

  const lineStagingResult = useLineStaging({
    filePath: source.filePath,
    staged: isStagingMode ? source.staged : false,
    hunks,
  });

  const isOperationPending =
    isHunkStagingPending || lineStagingResult.isLineStagingPending;

  const handleToggleInline = useCallback(() => {
    setDiffViewMode(inline ? "side-by-side" : "inline");
  }, [inline, setDiffViewMode]);

  const handleToggleCollapse = useCallback(() => {
    setDiffCollapseUnchanged(!collapseUnchanged);
  }, [collapseUnchanged, setDiffCollapseUnchanged]);

  const allHunkIndices = useMemo(() => hunks.map((_, i) => i), [hunks]);

  const handleStageAll = useCallback(() => {
    stageHunks(allHunkIndices);
  }, [stageHunks, allHunkIndices]);

  const handleUnstageAll = useCallback(() => {
    unstageHunks(allHunkIndices);
  }, [unstageHunks, allHunkIndices]);

  if (isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center bg-ctp-mantle">
        <Loader2 className="w-5 h-5 animate-spin text-ctp-overlay1" />
      </div>
    );
  }

  if (error || !result || result.status === "error") {
    return (
      <BladeContentError
        message="Failed to load diff"
        detail={
          result?.status === "error"
            ? getErrorMessage(result.error)
            : error?.message
        }
        onRetry={() => refetch()}
      />
    );
  }

  const diff = result.data;

  if (diff.isBinary) {
    return (
      <div className="flex-1 flex items-center justify-center bg-ctp-mantle">
        <p className="text-ctp-overlay1 text-sm">
          Binary file - diff not available
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden h-full">
      <DiffToolbar
        inline={inline}
        onToggleInline={handleToggleInline}
        collapseUnchanged={collapseUnchanged}
        onToggleCollapse={handleToggleCollapse}
        isMarkdown={isMarkdown}
        showPreview={showPreview}
        onTogglePreview={() => setShowPreview((v) => !v)}
        trailing={
          isStagingMode ? (
            <StagingDiffNavigation
              currentFilePath={source.filePath}
              staged={source.staged}
            />
          ) : undefined
        }
        stagingActions={
          isStagingMode
            ? {
                staged: source.staged,
                hunkCount: hunks.length,
                onStageAll: handleStageAll,
                onUnstageAll: handleUnstageAll,
                isPending: isOperationPending,
              }
            : undefined
        }
      />
      {hunksError && (
        <p
          role="alert"
          className="px-3 py-1.5 text-xs text-ctp-red bg-ctp-red/10"
        >
          Hunks and lines cannot be staged: {hunksError}
        </p>
      )}
      {showPreview && isMarkdown ? (
        <DiffMarkdownPreview
          content={diff.newContent}
          filePath={source.filePath}
        />
      ) : (
        <DiffContent
          original={diff.oldContent}
          modified={diff.newContent}
          language={diff.language}
          inline={inline}
          collapseUnchanged={collapseUnchanged}
          stagingSource={
            isStagingMode
              ? {
                  filePath: source.filePath,
                  staged: source.staged,
                  hunks,
                  isOperationPending,
                  onToggleHunk: toggleHunk,
                  lineSelection: lineStagingResult,
                }
              : undefined
          }
        />
      )}
    </div>
  );
}

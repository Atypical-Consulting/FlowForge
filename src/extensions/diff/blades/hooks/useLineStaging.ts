import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import type { DiffHunkDetail } from "../../../../bindings";
import { commands } from "../../../../bindings";
import { changedLineIds, type LineId, selectedRanges } from "../lib/diffUtils";

interface UseLineStagingOptions {
  filePath: string;
  staged: boolean;
  hunks: DiffHunkDetail[];
}

export function useLineStaging({
  filePath,
  staged,
  hunks,
}: UseLineStagingOptions) {
  const queryClient = useQueryClient();
  const [selectedLines, setSelectedLines] = useState<Set<LineId>>(new Set());
  const lastClickedLine = useRef<LineId | null>(null);

  const invalidateAll = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["stagingStatus"] });
    queryClient.invalidateQueries({ queryKey: ["fileDiff", filePath] });
    queryClient.invalidateQueries({ queryKey: ["fileDiffHunks", filePath] });
  }, [queryClient, filePath]);

  const toggleLine = useCallback((line: LineId) => {
    setSelectedLines((prev) => {
      const next = new Set(prev);
      if (next.has(line)) next.delete(line);
      else next.add(line);
      return next;
    });
    lastClickedLine.current = line;
  }, []);

  const selectRange = useCallback(
    (toLine: LineId) => {
      const all = hunks.flatMap(changedLineIds);
      const to = all.indexOf(toLine);
      const last = lastClickedLine.current;
      const from = last && all.includes(last) ? all.indexOf(last) : to;
      const range = all.slice(Math.min(from, to), Math.max(from, to) + 1);
      setSelectedLines((prev) => new Set([...prev, ...range]));
      lastClickedLine.current = toLine;
    },
    [hunks],
  );

  const clearSelection = useCallback(() => {
    setSelectedLines(new Set());
    lastClickedLine.current = null;
  }, []);

  const stageLinesMutation = useMutation({
    mutationFn: async () => {
      const hunk = findHunkForSelection(selectedLines, hunks);
      const result = await commands.stageLines(
        filePath,
        hunk.index,
        selectedRanges(hunk, selectedLines),
      );
      if (result.status === "error") throw new Error(String(result.error));
      return result.data;
    },
    onSuccess: () => {
      clearSelection();
      invalidateAll();
    },
  });

  const unstageLinesMutation = useMutation({
    mutationFn: async () => {
      const hunk = findHunkForSelection(selectedLines, hunks);
      const result = await commands.unstageLines(
        filePath,
        hunk.index,
        selectedRanges(hunk, selectedLines),
      );
      if (result.status === "error") throw new Error(String(result.error));
      return result.data;
    },
    onSuccess: () => {
      clearSelection();
      invalidateAll();
    },
  });

  const stageSelectedLines = useCallback(() => {
    if (selectedLines.size === 0) return;
    if (staged) unstageLinesMutation.mutate();
    else stageLinesMutation.mutate();
  }, [selectedLines, staged, stageLinesMutation, unstageLinesMutation]);

  const isLineStagingPending =
    stageLinesMutation.isPending || unstageLinesMutation.isPending;

  return {
    selectedLines,
    toggleLine,
    selectRange,
    clearSelection,
    stageSelectedLines,
    isLineStagingPending,
    hasSelection: selectedLines.size > 0,
  };
}

export type LineSelection = ReturnType<typeof useLineStaging>;

function findHunkForSelection(
  selectedLines: Set<LineId>,
  hunks: DiffHunkDetail[],
): DiffHunkDetail {
  const hunk = hunks.find((h) =>
    changedLineIds(h).some((id) => selectedLines.has(id)),
  );
  if (!hunk) throw new Error("No hunk found for selection");
  return hunk;
}

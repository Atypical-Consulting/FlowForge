import { useMutation } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { orThrow } from "@/core/lib/orThrow";
import { INDEX_SCOPE } from "@/core/lib/queryClient";
import { toast } from "@/framework/stores/toast";
import type { DiffHunkDetail } from "../../../../bindings";
import { commands } from "../../../../bindings";
import { changedLineIds, type LineId, selectedRanges } from "../lib/diffUtils";
import { usePartialStaging } from "./useHunkStaging";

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
  const [selectedLines, setSelectedLines] = useState<Set<LineId>>(new Set());
  const lastClickedLine = useRef<LineId | null>(null);

  const { invalidateAll, whenIdle, mutationKey } = usePartialStaging(filePath);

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

  // Line numbers only mean something for the hunks they were ticked in.
  // biome-ignore lint/correctness/useExhaustiveDependencies: hunks is the trigger
  useEffect(clearSelection, [hunks]);

  const { mutate, isPending: isLineStagingPending } = useMutation({
    scope: INDEX_SCOPE,
    mutationKey,
    mutationFn: async () => {
      const run = staged ? commands.unstageLines : commands.stageLines;
      // Last hunk first: staging one shifts the index of those after it.
      for (const hunk of [...hunks].reverse()) {
        const ranges = selectedRanges(hunk, selectedLines);
        if (ranges.length === 0) continue;
        await orThrow(run(filePath, hunk.id, ranges));
      }
    },
    onSuccess: clearSelection,
    onError: (error) =>
      toast.error(
        `Could not ${staged ? "unstage" : "stage"}: ${error.message}`,
      ),
    onSettled: invalidateAll,
  });

  const stageSelectedLines = useCallback(() => {
    if (selectedLines.size > 0) whenIdle(mutate);
  }, [selectedLines, mutate, whenIdle]);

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

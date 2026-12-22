import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { orThrow } from "@/core/lib/orThrow";
import { toast } from "@/framework/stores/toast";
import type { DiffHunkDetail } from "../../../../bindings";
import { commands } from "../../../../bindings";

/** Stable, so that "no hunks yet" is not a change on every render. */
const NO_HUNKS: DiffHunkDetail[] = [];

interface UseHunkStagingOptions {
  filePath: string;
  staged: boolean;
  enabled?: boolean;
}

export function useHunkStaging({
  filePath,
  staged,
  enabled = true,
}: UseHunkStagingOptions) {
  const queryClient = useQueryClient();

  const hunkQuery = useQuery({
    queryKey: ["fileDiffHunks", filePath, staged],
    queryFn: () => commands.getFileDiffHunks(filePath, staged),
    enabled,
    staleTime: 2000,
    refetchInterval: 2000,
  });

  const invalidateAll = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["stagingStatus"] });
    queryClient.invalidateQueries({ queryKey: ["fileDiff", filePath] });
    queryClient.invalidateQueries({ queryKey: ["fileDiffHunks", filePath] });
  }, [queryClient, filePath]);

  const stageHunksMutation = useMutation({
    mutationFn: (hunkIndices: number[]) =>
      orThrow(commands.stageHunks(filePath, hunkIndices)),
    onError: (error) => toast.error(`Could not stage: ${error.message}`),
    onSettled: invalidateAll,
  });

  const unstageHunksMutation = useMutation({
    mutationFn: (hunkIndices: number[]) =>
      orThrow(commands.unstageHunks(filePath, hunkIndices)),
    onError: (error) => toast.error(`Could not unstage: ${error.message}`),
    onSettled: invalidateAll,
  });

  const toggleHunk = useCallback(
    (hunkIndex: number) => {
      if (staged) {
        unstageHunksMutation.mutate([hunkIndex]);
      } else {
        stageHunksMutation.mutate([hunkIndex]);
      }
    },
    [staged, stageHunksMutation, unstageHunksMutation],
  );

  const isOperationPending =
    stageHunksMutation.isPending || unstageHunksMutation.isPending;

  const hunks: DiffHunkDetail[] =
    hunkQuery.data?.status === "ok" ? hunkQuery.data.data : NO_HUNKS;

  return {
    hunks,
    isLoadingHunks: hunkQuery.isLoading,
    toggleHunk,
    stageHunks: stageHunksMutation.mutate,
    unstageHunks: unstageHunksMutation.mutate,
    isOperationPending,
    invalidateAll,
  };
}

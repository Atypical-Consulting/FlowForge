import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { orThrow } from "@/core/lib/orThrow";
import { toast } from "@/framework/stores/toast";
import type { DiffHunkDetail } from "../../../../bindings";
import { commands } from "../../../../bindings";

/** Stable, so that "no hunks yet" is not a change on every render. */
const NO_HUNKS: DiffHunkDetail[] = [];

const PARTIAL_STAGING = ["partialStaging"];

/**
 * Hunk indices and line numbers go stale as soon as anything is staged. An
 * operation therefore lasts until the hunks have been read again, and no other
 * one may start before that.
 */
export function usePartialStaging(filePath: string) {
  const queryClient = useQueryClient();

  const invalidateAll = useCallback(async () => {
    queryClient.invalidateQueries({ queryKey: ["stagingStatus"] });
    queryClient.invalidateQueries({ queryKey: ["fileDiff", filePath] });
    await queryClient.invalidateQueries({
      queryKey: ["fileDiffHunks", filePath],
    });
  }, [queryClient, filePath]);

  const whenIdle = useCallback(
    (run: () => void) => {
      if (queryClient.isMutating({ mutationKey: PARTIAL_STAGING }) === 0) run();
    },
    [queryClient],
  );

  return { invalidateAll, whenIdle, mutationKey: PARTIAL_STAGING };
}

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
  const hunkQuery = useQuery({
    queryKey: ["fileDiffHunks", filePath, staged],
    queryFn: () => commands.getFileDiffHunks(filePath, staged),
    enabled,
    staleTime: 2000,
    refetchInterval: 2000,
  });

  const { invalidateAll, whenIdle, mutationKey } = usePartialStaging(filePath);

  const stageHunksMutation = useMutation({
    mutationKey,
    mutationFn: (hunkIndices: number[]) =>
      orThrow(commands.stageHunks(filePath, hunkIndices)),
    onError: (error) => toast.error(`Could not stage: ${error.message}`),
    onSettled: invalidateAll,
  });

  const unstageHunksMutation = useMutation({
    mutationKey,
    mutationFn: (hunkIndices: number[]) =>
      orThrow(commands.unstageHunks(filePath, hunkIndices)),
    onError: (error) => toast.error(`Could not unstage: ${error.message}`),
    onSettled: invalidateAll,
  });

  const { mutate: stage } = stageHunksMutation;
  const { mutate: unstage } = unstageHunksMutation;
  const stageHunks = useCallback(
    (indices: number[]) => whenIdle(() => stage(indices)),
    [whenIdle, stage],
  );
  const unstageHunks = useCallback(
    (indices: number[]) => whenIdle(() => unstage(indices)),
    [whenIdle, unstage],
  );
  const toggleHunk = useCallback(
    (hunkIndex: number) => (staged ? unstageHunks : stageHunks)([hunkIndex]),
    [staged, stageHunks, unstageHunks],
  );

  const isOperationPending =
    stageHunksMutation.isPending || unstageHunksMutation.isPending;

  const hunks: DiffHunkDetail[] =
    hunkQuery.data?.status === "ok" ? hunkQuery.data.data : NO_HUNKS;

  return {
    hunks,
    isLoadingHunks: hunkQuery.isLoading,
    toggleHunk,
    stageHunks,
    unstageHunks,
    isOperationPending,
  };
}

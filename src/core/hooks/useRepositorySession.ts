import { useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useRef } from "react";
import { getNavigationActor } from "@/framework/layout/navigation/context";
import { resetAllStores } from "@/framework/stores/registry";
import { refreshRepositoryState } from "../lib/repositoryRefresh";
import { useGitOpsStore } from "../stores/domain/git-ops";

/**
 * Start afresh whenever another repository is opened, whoever opened it (repo
 * switcher, clone, worktree, welcome page): the blades, the selection and the
 * cached data all describe the previous one.
 */
export function useRepositorySession() {
  const queryClient = useQueryClient();
  const repoPath = useGitOpsStore((s) => s.repoStatus?.repoPath);
  const previousPath = useRef<string>(undefined);

  // Layout effect: before the panels fetch, and before anything stale paints.
  useLayoutEffect(() => {
    const isFirst = previousPath.current === undefined;
    if (repoPath) previousPath.current = repoPath;
    else if (isFirst) return;

    // The repository is gone, there is nothing left to "stay" on: answer the
    // unsaved-changes question the reset may raise.
    const navigation = getNavigationActor();
    navigation.send({ type: "RESET_STACK" });
    navigation.send({ type: "CONFIRM_DISCARD" });
    if (!repoPath || isFirst) return;

    const { repoStatus } = useGitOpsStore.getState();
    resetAllStores();
    useGitOpsStore.setState({ repoStatus });
    queryClient.resetQueries();
    refreshRepositoryState(queryClient).catch((e) => {
      console.error("Failed to load the repository:", e);
    });
  }, [repoPath, queryClient]);
}

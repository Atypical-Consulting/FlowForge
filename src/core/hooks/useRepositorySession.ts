import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef } from "react";
import { useBladeRegistry } from "@/framework/layout/bladeRegistry";
import { getNavigationActor } from "@/framework/layout/navigation/context";
import { resetAllStores } from "@/framework/stores/registry";
import { refreshRepositoryState } from "../lib/repositoryRefresh";
import { showTopologyView } from "../lib/topologyNavigation";
import { useGitOpsStore } from "../stores/domain/git-ops";
import { usePreferencesStore } from "../stores/domain/preferences";

/**
 * Start afresh whenever another repository is opened, whoever opened it (repo
 * switcher, clone, worktree, welcome page): the blades, the selection and the
 * cached data all describe the previous one.
 */
export function useRepositorySession(settingsLoaded: boolean) {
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
    if (!repoPath) return;
    if (isFirst) {
      // The panels load their own lists; nobody does for the Undo button.
      void useGitOpsStore.getState().loadUndoInfo();
      return;
    }

    const { repoStatus } = useGitOpsStore.getState();
    resetAllStores();
    useGitOpsStore.setState({ repoStatus });
    queryClient.resetQueries();
    refreshRepositoryState(queryClient).catch((e) => {
      console.error("Failed to load the repository:", e);
    });
  }, [repoPath, queryClient]);

  // Show the default view once per opened repository, as soon as both the
  // settings and the Topology extension are loaded.
  const hasTopology = useBladeRegistry((s) => s.items.has("topology-graph"));
  const shownFor = useRef<string>(undefined);

  useEffect(() => {
    if (!repoPath) shownFor.current = undefined;
    if (!repoPath || !settingsLoaded || !hasTopology) return;
    if (shownFor.current === repoPath) return;
    shownFor.current = repoPath;
    const { defaultTab } = usePreferencesStore.getState().settingsData.general;
    const { bladeStack } = getNavigationActor().getSnapshot().context;
    if (defaultTab === "changes" || bladeStack.length > 1) return;
    showTopologyView(defaultTab === "history" ? "history" : "graph");
  }, [repoPath, settingsLoaded, hasTopology]);
}

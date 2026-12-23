import { useMemo } from "react";
import { classifyBranch, type EnrichedBranch } from "../lib/branchClassifier";
import {
  useGitOpsStore as useBranchStore,
  useGitOpsStore as useRepositoryStore,
} from "../stores/domain/git-ops";
import { usePreferencesStore as useBranchMetadataStore } from "../stores/domain/preferences";

export function useBranches() {
  const repoPath = useRepositoryStore((s) => s.repoStatus?.repoPath ?? "");
  const {
    branchList: branches,
    branchAllList: allBranches,
    branchIsLoading: isLoading,
    branchError: error,
    loadBranches,
    loadAllBranches,
  } = useBranchStore();
  const gitflowConfig = useRepositoryStore(
    (s) => s.gitflowStatus?.context.config,
  );
  const metadata = useBranchMetadataStore();

  const enriched = useMemo((): EnrichedBranch[] => {
    if (!repoPath) return [];
    const pins = new Set(metadata.metaPinnedBranches[repoPath] ?? []);
    const recents = metadata.metaRecentBranches[repoPath] ?? [];
    const recentMap = new Map(recents.map((r) => [r.name, r.lastVisited]));

    return allBranches.map((branch) => ({
      ...branch,
      branchType: classifyBranch(
        branch.name,
        gitflowConfig,
        branch.remoteName ?? undefined,
      ),
      isPinned: pins.has(branch.name),
      lastVisited: recentMap.get(branch.name) ?? null,
    }));
  }, [
    allBranches,
    gitflowConfig,
    metadata.metaPinnedBranches,
    metadata.metaRecentBranches,
    repoPath,
  ]);

  return {
    branches: enriched,
    localBranches: branches,
    isLoading,
    error,
    loadBranches,
    loadAllBranches,
    repoPath,
  };
}

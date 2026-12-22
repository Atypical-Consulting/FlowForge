import { useEffect } from "react";
import {
  useGitOpsStore as useRepositoryStore,
  useGitOpsStore as useTopologyStore,
} from "../stores/domain/git-ops";

export function useCommitGraph() {
  const repoPath = useRepositoryStore((s) => s.repoStatus?.repoPath);
  const {
    nodes,
    edges,
    topologyIsLoading: isLoading,
    topologyError: error,
    topologyHasMore: hasMore,
    topologySelectedCommit: selectedCommit,
    loadGraph,
    loadMore,
    selectCommit,
    resetTopology: reset,
  } = useTopologyStore();

  // Load the graph once per repository. The status object itself is replaced on
  // every refresh, which must not blank the graph or drop the selection.
  useEffect(() => {
    if (repoPath) {
      loadGraph();
    }
    return () => reset();
  }, [repoPath, loadGraph, reset]);

  const handleLoadMore = () => {
    if (hasMore && !isLoading) {
      loadMore();
    }
  };

  return {
    nodes,
    edges,
    isLoading,
    error,
    hasMore,
    selectedCommit,
    selectCommit,
    loadMore: handleLoadMore,
    refresh: loadGraph,
  };
}

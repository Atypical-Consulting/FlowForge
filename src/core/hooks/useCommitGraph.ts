import { useQuery } from "@tanstack/react-query";
import type { GraphScope } from "../../bindings";
import { useGitOpsStore } from "../stores/domain/git-ops";

/**
 * Keeps the history in the store loaded while something shows it. Whatever may
 * have changed it invalidates "commitHistory"; reloading is cheap when no ref
 * has moved, and leaves the commits, the selection and the pages as they are.
 */
export function useCommitGraph(scope: GraphScope) {
  const repoPath = useGitOpsStore((s) => s.repoStatus?.repoPath);
  useQuery({
    queryKey: ["commitHistory", scope],
    queryFn: async () => {
      await useGitOpsStore.getState().loadGraph(scope);
      return null;
    },
    enabled: !!repoPath,
    // Another scope may have replaced it in the store since.
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

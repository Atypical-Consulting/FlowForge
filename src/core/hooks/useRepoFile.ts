import { useQuery } from "@tanstack/react-query";
import { commands } from "../../bindings";
import { useGitOpsStore } from "../stores/domain/git-ops";

/**
 * Hook to load a file's content from the repository at HEAD.
 *
 * Returns { content, isBinary, size } on success.
 * Uses react-query; the cached copy is shown while HEAD is read again.
 */
export function useRepoFile(filePath: string) {
  const repoPath = useGitOpsStore((s) => s.repoStatus?.repoPath);
  return useQuery({
    queryKey: ["repoFile", repoPath, filePath],
    queryFn: async () => {
      const result = await commands.readRepoFile(filePath);
      if (result.status === "ok") {
        return result.data;
      }
      throw new Error(
        result.error.type === "EmptyRepository"
          ? "Repository has no commits"
          : `Failed to read file: ${filePath}`,
      );
    },
    // HEAD moves with every commit and checkout: always re-read on mount
    staleTime: 0,
    retry: 1,
  });
}

import type { QueryClient } from "@tanstack/react-query";
import { useGitOpsStore } from "../stores/domain/git-ops";
import { queryClient as sharedQueryClient } from "./queryClient";

/**
 * TanStack Query keys whose data depends on HEAD, refs or the working tree.
 * Every mutation that can move HEAD (checkout, gitflow start/finish, merge,
 * undo, ...) must invalidate these.
 */
export const REPOSITORY_QUERY_KEYS: readonly (readonly string[])[] = [
  ["repositoryStatus"],
  ["stagingStatus"],
  ["commitHistory"],
  ["commitSearch"],
  // Conflicted-file list of the conflict-resolution blade: changes with the
  // index (merge, abort, `git add` of a resolved file from a terminal).
  ["conflictFiles"],
  // Contents of what is open: a file of HEAD, the repository browser, a diff.
  ["repoFile"],
  ["repoFiles"],
  ["fileDiff"],
  ["fileDiffHunks"],
];

/**
 * Invalidate every repository-dependent TanStack query, and reload the
 * repository status, which lives in the store (its dirty flag drives the
 * header dot and the "stash before switching" question).
 */
export function invalidateRepositoryQueries(
  queryClient: QueryClient = sharedQueryClient,
): Promise<void> {
  for (const queryKey of REPOSITORY_QUERY_KEYS) {
    queryClient.invalidateQueries({ queryKey: [...queryKey] });
  }
  return useGitOpsStore.getState().refreshRepoStatus();
}

/**
 * Refresh all frontend state that can change when HEAD or refs move.
 *
 * The header branch indicator, both branch lists (local `branchList` and the
 * local + remote `branchAllList` rendered by the sidebar), gitflow panel,
 * tags, stashes, undo info and the worktree list (whose main entry shows the
 * checked-out branch) are backed by the git-ops Zustand store rather than
 * TanStack queries, so invalidating query keys alone leaves them stale.
 * This helper is the single post-mutation refresh shared by gitflow
 * operations, gitflow init and the "Refresh All" command. The file watcher has
 * its own, `refreshAfterChange`.
 *
 * Rejects with an aggregated error when any refresh failed, so callers such
 * as the gitflow machine can surface a "stale data" state. The history follows
 * "commitHistory" for as long as it is shown (see `useCommitGraph`).
 */
export async function refreshRepositoryState(
  queryClient: QueryClient = sharedQueryClient,
): Promise<void> {
  const store = useGitOpsStore.getState();
  const tasks: Promise<void>[] = [
    invalidateRepositoryQueries(queryClient),
    store.reloadBranchLists(),
    store.refreshGitflow(),
    store.loadUndoInfo(),
    store.loadTags(),
    store.loadStashes(),
    // `git worktree list` is cheap and loadWorktrees never rejects (it records
    // its error in the store), so the sidebar row/badge follow HEAD for free.
    store.loadWorktrees(),
  ];

  const results = await Promise.allSettled(tasks);
  const errors = results
    .filter((r): r is PromiseRejectedResult => r.status === "rejected")
    .map((r) =>
      r.reason instanceof Error
        ? r.reason.message
        : String(r.reason ?? "Refresh failed"),
    );

  if (errors.length > 0) {
    throw new Error(errors.join("; "));
  }
}

/** Refreshes under way, and whether another change came in meanwhile. */
const underWay = new Map<string, boolean>();

/**
 * Starting over at each change would never end while files keep changing (a
 * build, a test runner) faster than a slow disk answers. So let a refresh end,
 * then do it once more for what changed meanwhile.
 */
function refreshInTurn(name: string, refresh: () => Promise<unknown>) {
  if (underWay.has(name)) {
    underWay.set(name, true);
    return;
  }
  underWay.set(name, false);
  const { repoStatus } = useGitOpsStore.getState();
  refresh()
    .catch((e) => console.error("Failed to refresh repository state:", e))
    .finally(() => {
      const hasChanged = underWay.get(name);
      underWay.delete(name);
      const isOpen =
        useGitOpsStore.getState().repoStatus?.repoPath === repoStatus?.repoPath;
      if (hasChanged && isOpen) refreshInTurn(name, refresh);
    });
}

/** Refresh what can have changed with these files, as told by the watcher. */
export function refreshAfterChange(
  paths: readonly string[],
  queryClient: QueryClient = sharedQueryClient,
): void {
  const store = useGitOpsStore.getState();
  for (const queryKey of REPOSITORY_QUERY_KEYS)
    refreshInTurn(queryKey[0], () =>
      queryClient.invalidateQueries({ queryKey: [...queryKey] }),
    );
  refreshInTurn("status", store.refreshRepoStatus);
  refreshInTurn("undo", store.loadUndoInfo);
  if (!containsGitDirPath(paths)) return;
  // HEAD or a ref moved (branch switch/create/delete, fetch, tag...), possibly
  // from outside the app: the lists in the store follow too.
  refreshInTurn("branches", store.reloadBranchLists);
  refreshInTurn("gitflow", store.refreshGitflow);
  refreshInTurn("tags", store.loadTags);
  refreshInTurn("stashes", store.loadStashes);
  refreshInTurn("worktrees", store.loadWorktrees);
}

/**
 * Whether a file-watcher payload contains a path inside the `.git` directory.
 * The backend only forwards `.git/HEAD`, `.git/packed-refs` and `.git/refs/**`,
 * so a hit means HEAD or a ref moved (branch switch, create, delete, fetch).
 */
export function containsGitDirPath(paths: readonly string[]): boolean {
  return paths.some((p) => p.split(/[\\/]/).includes(".git"));
}

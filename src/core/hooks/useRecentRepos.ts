import { useCallback, useEffect, useMemo, useState } from "react";
import { listOf } from "@/framework/stores/persistence/shape";
import { getStore } from "@/framework/stores/persistence/tauri";
import { useGitOpsStore } from "../stores/domain/git-ops";
import { usePreferencesStore } from "../stores/domain/preferences";

export interface RecentRepo {
  path: string;
  name: string;
  lastOpened: number;
  /** Derived from the pins of the preferences store, which the switcher shares. */
  isPinned?: boolean;
}

export const isRecentRepo = (v: unknown): v is RecentRepo => {
  const repo = v as RecentRepo | null;
  return typeof repo?.path === "string" && typeof repo.name === "string";
};

const MAX_RECENT_REPOS = 10;
const RECENT_REPOS_KEY = "recent-repositories";

const pinnedPaths = () => usePreferencesStore.getState().navPinnedRepoPaths;

/** Each change reads the saved list first: run them one after another. */
let queue: Promise<unknown> = Promise.resolve();

/** Resolves to the new list, or null when it could not be saved. */
function changeRecentRepos(
  change: (existing: RecentRepo[]) => RecentRepo[],
): Promise<RecentRepo[] | null> {
  const run = queue.then(async () => {
    try {
      const store = await getStore();
      const updated = change(
        listOf(await store.get(RECENT_REPOS_KEY), isRecentRepo),
      );
      await store.set(RECENT_REPOS_KEY, updated);
      // Flush to disk: nothing else is guaranteed to save the store before the
      // app closes, and a lost timestamp reorders the welcome-screen list.
      await store.save();
      return updated;
    } catch (e) {
      console.error("Failed to save the recent repositories:", e);
      return null;
    }
  });
  queue = run;
  return run;
}

/**
 * Put a repository at the front of the persisted recent list. Usable outside
 * React; returns the new list, or null when it could not be saved.
 */
export function recordRecentRepo(
  path: string,
  name?: string,
): Promise<RecentRepo[] | null> {
  // The user may have picked a folder inside the repository that is now open.
  const root = useGitOpsStore.getState().repoStatus?.repoPath ?? path;
  return changeRecentRepos((existing) => {
    const pinned = pinnedPaths();
    const others = existing.filter((r) => r.path !== root && r.path !== path);
    // Drop the oldest entries over the limit, but never a pinned one
    const isPinned = (r: RecentRepo) => pinned.includes(r.path);
    let room = MAX_RECENT_REPOS - 1 - others.filter(isPinned).length;
    return [
      {
        path: root,
        name: name || root.split(/[/\\]/).filter(Boolean).pop() || root,
        lastOpened: Date.now(),
      },
      ...others.filter((r) => isPinned(r) || room-- > 0),
    ];
  });
}

export function useRecentRepos() {
  const [recentRepos, setRecentRepos] = useState<RecentRepo[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const loadRecentRepos = useCallback(async () => {
    try {
      const store = await getStore();
      setRecentRepos(listOf(await store.get(RECENT_REPOS_KEY), isRecentRepo));
    } catch (e) {
      console.error("Failed to load recent repos:", e);
      setRecentRepos([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Load recent repos on mount
  useEffect(() => {
    loadRecentRepos();
  }, [loadRecentRepos]);

  const addRecentRepo = useCallback(async (path: string, name?: string) => {
    const updated = await recordRecentRepo(path, name);
    if (updated) setRecentRepos(updated);
  }, []);

  const removeRecentRepo = useCallback(async (path: string) => {
    void usePreferencesStore.getState().unpinRepo(path);
    const updated = await changeRecentRepos((existing) =>
      existing.filter((r) => r.path !== path),
    );
    if (updated) setRecentRepos(updated);
  }, []);

  const togglePin = useCallback(async (path: string) => {
    const { pinRepo, unpinRepo } = usePreferencesStore.getState();
    await (pinnedPaths().includes(path) ? unpinRepo(path) : pinRepo(path));
  }, []);

  const pinned = usePreferencesStore((s) => s.navPinnedRepoPaths);
  const sortedRepos = useMemo(
    () =>
      recentRepos
        .map((r) => ({ ...r, isPinned: pinned.includes(r.path) }))
        .sort(
          (a, b) =>
            Number(b.isPinned) - Number(a.isPinned) ||
            b.lastOpened - a.lastOpened,
        ),
    [recentRepos, pinned],
  );

  return {
    recentRepos: sortedRepos,
    isLoading,
    addRecentRepo,
    removeRecentRepo,
    togglePin,
    refresh: loadRecentRepos,
  };
}

import { useCallback, useEffect, useMemo, useState } from "react";
import { getStore } from "@/framework/stores/persistence/tauri";

export interface RecentRepo {
  path: string;
  name: string;
  lastOpened: number;
  isPinned?: boolean;
}

const MAX_RECENT_REPOS = 10;
const RECENT_REPOS_KEY = "recent-repositories";

/**
 * Put a repository at the front of the persisted recent list. Usable outside
 * React; returns the new list, or null when it could not be saved.
 */
export async function recordRecentRepo(
  path: string,
  name?: string,
): Promise<RecentRepo[] | null> {
  try {
    const store = await getStore();
    const existing = (await store.get<RecentRepo[]>(RECENT_REPOS_KEY)) || [];

    // Extract folder name from path if not provided
    const repoName = name || path.split(/[/\\]/).filter(Boolean).pop() || path;

    // Preserve isPinned when re-adding an existing repo
    const existingEntry = existing.find((r) => r.path === path);
    const others = existing.filter((r) => r.path !== path);

    // Drop the oldest entries over the limit, but never a pinned one
    let room = MAX_RECENT_REPOS - 1 - others.filter((r) => r.isPinned).length;
    const kept = others.filter((r) => r.isPinned || room-- > 0);

    // Add to front with updated timestamp, preserving pin state
    const updated: RecentRepo[] = [
      {
        path,
        name: repoName,
        lastOpened: Date.now(),
        isPinned: existingEntry?.isPinned,
      },
      ...kept,
    ];

    await store.set(RECENT_REPOS_KEY, updated);
    // Flush to disk: nothing else is guaranteed to save the store before the
    // app closes, and a lost timestamp reorders the welcome-screen list.
    await store.save();
    return updated;
  } catch (e) {
    console.error("Failed to add recent repo:", e);
    return null;
  }
}

export function useRecentRepos() {
  const [recentRepos, setRecentRepos] = useState<RecentRepo[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const loadRecentRepos = useCallback(async () => {
    try {
      const store = await getStore();
      const repos = await store.get<RecentRepo[]>(RECENT_REPOS_KEY);
      setRecentRepos(repos || []);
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
    try {
      const store = await getStore();
      const existing = (await store.get<RecentRepo[]>(RECENT_REPOS_KEY)) || [];
      const updated = existing.filter((r) => r.path !== path);
      await store.set(RECENT_REPOS_KEY, updated);
      // Flush to disk: nothing else is guaranteed to save the store before the
      // app closes, and a lost timestamp reorders the welcome-screen list.
      await store.save();
      setRecentRepos(updated);
    } catch (e) {
      console.error("Failed to remove recent repo:", e);
    }
  }, []);

  const togglePin = useCallback(async (path: string) => {
    try {
      const store = await getStore();
      const existing = (await store.get<RecentRepo[]>(RECENT_REPOS_KEY)) || [];
      const updated = existing.map((r) =>
        r.path === path ? { ...r, isPinned: !r.isPinned } : r,
      );
      await store.set(RECENT_REPOS_KEY, updated);
      // Flush to disk: nothing else is guaranteed to save the store before the
      // app closes, and a lost timestamp reorders the welcome-screen list.
      await store.save();
      setRecentRepos(updated);
    } catch (e) {
      console.error("Failed to toggle pin:", e);
    }
  }, []);

  const sortedRepos = useMemo(() => {
    return [...recentRepos].sort((a, b) => {
      if (a.isPinned && !b.isPinned) return -1;
      if (!a.isPinned && b.isPinned) return 1;
      return b.lastOpened - a.lastOpened;
    });
  }, [recentRepos]);

  return {
    recentRepos: sortedRepos,
    isLoading,
    addRecentRepo,
    removeRecentRepo,
    togglePin,
    refresh: loadRecentRepos,
  };
}

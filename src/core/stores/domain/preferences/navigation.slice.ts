import type { StateCreator } from "zustand";
import {
  isString,
  listOf,
  listsOf,
} from "@/framework/stores/persistence/shape";
import { getStore } from "@/framework/stores/persistence/tauri";
import { isRecentRepo } from "../../../hooks/useRecentRepos";
import type { PreferencesStore } from "./index";
import type { PreferencesMiddleware } from "./types";

const MAX_RECENT_BRANCHES = 3;

export interface NavigationSlice {
  // Panel state (ephemeral)
  navRepoDropdownOpen: boolean;
  navBranchDropdownOpen: boolean;

  // Persisted state
  navPinnedRepoPaths: string[];
  navRecentBranchesPerRepo: Record<string, string[]>;

  // Actions -- panel
  toggleNavRepoDropdown: () => void;
  toggleNavBranchDropdown: () => void;
  closeNavPanels: () => void;

  // Actions -- pinned repos
  pinRepo: (path: string) => Promise<void>;
  unpinRepo: (path: string) => Promise<void>;
  isRepoPinned: (path: string) => boolean;

  // Actions -- recent branches
  addNavRecentBranch: (repoPath: string, branchName: string) => Promise<void>;
  getNavRecentBranches: (repoPath: string) => string[];

  // Actions -- last active branch

  // Initialization
  initNavigation: () => Promise<void>;
}

export const createNavigationSlice: StateCreator<
  PreferencesStore,
  PreferencesMiddleware,
  [],
  NavigationSlice
> = (set, get) => ({
  navRepoDropdownOpen: false,
  navBranchDropdownOpen: false,
  navPinnedRepoPaths: [],
  navRecentBranchesPerRepo: {},

  toggleNavRepoDropdown: () => {
    const { navRepoDropdownOpen } = get();
    set(
      {
        navRepoDropdownOpen: !navRepoDropdownOpen,
        navBranchDropdownOpen: false,
      },
      false,
      "preferences:nav/toggleRepoDropdown",
    );
  },

  toggleNavBranchDropdown: () => {
    const { navBranchDropdownOpen } = get();
    set(
      {
        navBranchDropdownOpen: !navBranchDropdownOpen,
        navRepoDropdownOpen: false,
      },
      false,
      "preferences:nav/toggleBranchDropdown",
    );
  },

  closeNavPanels: () => {
    set(
      { navRepoDropdownOpen: false, navBranchDropdownOpen: false },
      false,
      "preferences:nav/closePanels",
    );
  },

  pinRepo: async (path: string) => {
    const { navPinnedRepoPaths } = get();
    if (navPinnedRepoPaths.includes(path)) return;
    const updated = [...navPinnedRepoPaths, path];
    set({ navPinnedRepoPaths: updated }, false, "preferences:nav/pinRepo");
    try {
      const store = await getStore();
      await store.set("nav-pinned-repos", updated);
      await store.save();
    } catch (e) {
      console.error("Failed to persist pinned repos:", e);
    }
  },

  unpinRepo: async (path: string) => {
    const { navPinnedRepoPaths } = get();
    const updated = navPinnedRepoPaths.filter((p) => p !== path);
    set({ navPinnedRepoPaths: updated }, false, "preferences:nav/unpinRepo");
    try {
      const store = await getStore();
      await store.set("nav-pinned-repos", updated);
      await store.save();
    } catch (e) {
      console.error("Failed to persist pinned repos:", e);
    }
  },

  isRepoPinned: (path: string) => {
    return get().navPinnedRepoPaths.includes(path);
  },

  addNavRecentBranch: async (repoPath: string, branchName: string) => {
    const { navRecentBranchesPerRepo } = get();
    const existing = navRecentBranchesPerRepo[repoPath] || [];
    const filtered = existing.filter((b) => b !== branchName);
    const updated = [branchName, ...filtered].slice(0, MAX_RECENT_BRANCHES);
    const newMap = { ...navRecentBranchesPerRepo, [repoPath]: updated };
    set(
      { navRecentBranchesPerRepo: newMap },
      false,
      "preferences:nav/addRecentBranch",
    );
    try {
      const store = await getStore();
      await store.set("nav-recent-branches", newMap);
      await store.save();
    } catch (e) {
      console.error("Failed to persist recent branches:", e);
    }
  },

  getNavRecentBranches: (repoPath: string) => {
    return get().navRecentBranchesPerRepo[repoPath] || [];
  },

  initNavigation: async () => {
    try {
      const store = await getStore();
      let navPinnedRepoPaths = listOf(
        await store.get("nav-pinned-repos"),
        isString,
      );
      // The welcome page used to keep pins of its own, on the recent entries.
      const recents = listOf(
        await store.get("recent-repositories"),
        isRecentRepo,
      );
      if (recents.some((r) => r.isPinned)) {
        navPinnedRepoPaths = [
          ...new Set([
            ...navPinnedRepoPaths,
            ...recents.filter((r) => r.isPinned).map((r) => r.path),
          ]),
        ];
        await store.set("nav-pinned-repos", navPinnedRepoPaths);
        await store.set(
          "recent-repositories",
          recents.map(({ isPinned: _, ...recent }) => recent),
        );
        await store.save();
      }
      const navRecentBranchesPerRepo = listsOf(
        await store.get("nav-recent-branches"),
        isString,
      );
      set(
        {
          navPinnedRepoPaths,
          navRecentBranchesPerRepo,
        },
        false,
        "preferences:nav/init",
      );
    } catch (e) {
      console.error("Failed to initialize navigation:", e);
    }
  },
});

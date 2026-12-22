import { create } from "zustand";
import { devtools } from "zustand/middleware";
import { registerStoreForReset } from "@/framework/stores/registry";
import { commands } from "../../bindings";
import { getErrorMessage } from "../../core/lib/errors";
import { useGitOpsStore } from "../../core/stores/domain/git-ops";
import { trackRepository } from "../../core/stores/domain/git-ops/trackRepository";
import type { BranchHealthInfo, RepoInsights, TimeRange } from "./types";

interface InsightsState {
  // Data
  insights: RepoInsights | null;
  /** Null until known. */
  branchHealth: BranchHealthInfo[] | null;
  branchHealthError: string | null;
  isLoading: boolean;
  error: string | null;

  // Filters
  timeRange: TimeRange;
  selectedContributor: string | null;

  // Actions
  loadInsights: () => Promise<void>;
  loadBranchHealth: () => Promise<void>;
  setTimeRange: (range: TimeRange) => void;
  selectContributor: (email: string | null) => void;
  reset: () => void;
}

const STALE_DAYS = 30;

/** Identifies the latest load; the reply of an older one is dropped. */
let loadToken = 0;

export const useInsightsStore = create<InsightsState>()(
  devtools(
    (set, get) => ({
      insights: null,
      branchHealth: null,
      branchHealthError: null,
      isLoading: false,
      error: null,
      timeRange: 30,
      selectedContributor: null,

      loadInsights: async () => {
        const token = ++loadToken;
        const isSameRepository = trackRepository(useGitOpsStore.getState);
        // Data already on screen stays there while it is refreshed.
        set(
          { isLoading: !get().insights, error: null },
          false,
          "insights/load-start",
        );
        try {
          const result = await commands.getRepoInsights(get().timeRange);
          if (token !== loadToken || !isSameRepository()) return;
          if (result.status === "error") {
            set(
              { error: getErrorMessage(result.error), isLoading: false },
              false,
              "insights/load-error",
            );
            return;
          }
          set(
            { insights: result.data, isLoading: false },
            false,
            "insights/load-success",
          );
        } catch (e) {
          if (token !== loadToken || !isSameRepository()) return;
          set(
            {
              error: e instanceof Error ? e.message : String(e),
              isLoading: false,
            },
            false,
            "insights/load-error",
          );
        }
      },

      loadBranchHealth: async () => {
        const isSameRepository = trackRepository(useGitOpsStore.getState);
        try {
          const result = await commands.getBranchHealth(STALE_DAYS);
          if (!isSameRepository()) return;
          if (result.status === "error") {
            set({ branchHealthError: getErrorMessage(result.error) });
            return;
          }
          set(
            { branchHealth: result.data, branchHealthError: null },
            false,
            "insights/branch-health-loaded",
          );
        } catch (e) {
          if (isSameRepository())
            set({
              branchHealthError: e instanceof Error ? e.message : String(e),
            });
        }
      },

      setTimeRange: (range) => {
        set(
          { timeRange: range, insights: null },
          false,
          "insights/set-time-range",
        );
        get().loadInsights();
      },

      selectContributor: (email) => {
        set(
          { selectedContributor: email },
          false,
          "insights/select-contributor",
        );
      },

      reset: () => {
        set(
          {
            insights: null,
            branchHealth: null,
            branchHealthError: null,
            isLoading: false,
            error: null,
            timeRange: 30,
            selectedContributor: null,
          },
          false,
          "insights/reset",
        );
      },
    }),
    { name: "git-insights", enabled: import.meta.env.DEV },
  ),
);

// The selected contributor also filters the commit history: it must not leak
// into the next repository.
registerStoreForReset(useInsightsStore);

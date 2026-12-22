import type { StateCreator } from "zustand";
import { getNavigationActor } from "@/framework/layout/navigation/context";
import { resetAllStores } from "@/framework/stores/registry";
import { toast } from "@/framework/stores/toast";
import type { RepoStatus } from "../../../../bindings";
import { commands } from "../../../../bindings";
import { getErrorMessage } from "../../../lib/errors";
import type { GitOpsStore } from "./index";
import type { GitOpsMiddleware } from "./types";

export interface RepositorySlice {
  repoStatus: RepoStatus | null;
  repoIsLoading: boolean;
  repoError: string | null;

  /**
   * Rejects when the repository cannot be opened. The one already open stays
   * open then, in the backend as well as here.
   */
  openRepository: (path: string) => Promise<void>;
  /**
   * Adopt a repository the backend already has open (e.g. after a webview
   * reload) so the frontend shows it instead of the welcome screen. No-op
   * when a repository is already open on the frontend or the backend has none.
   */
  adoptOpenRepository: () => Promise<void>;
  refreshRepoStatus: () => Promise<void>;
  closeRepository: () => Promise<void>;
  clearRepoError: () => void;
}

export const createRepositorySlice: StateCreator<
  GitOpsStore,
  GitOpsMiddleware,
  [],
  RepositorySlice
> = (set, get) => ({
  repoStatus: null,
  repoIsLoading: false,
  repoError: null,

  openRepository: async (path: string) => {
    set(
      { repoIsLoading: true, repoError: null },
      undefined,
      "gitOps:repo/open",
    );
    try {
      const result = await commands.openRepository(path);
      if (result.status === "ok") {
        set(
          { repoStatus: result.data, repoIsLoading: false },
          undefined,
          "gitOps:repo/openOk",
        );
      } else {
        const errorMsg = getErrorMessage(result.error);
        set(
          { repoError: errorMsg, repoIsLoading: false },
          undefined,
          "gitOps:repo/openFail",
        );
        throw new Error(errorMsg);
      }
    } catch (e) {
      const errorMessage = e instanceof Error ? e.message : String(e);
      if (!get().repoError) {
        set({
          repoError: errorMessage,
          repoIsLoading: false,
        });
      }
      throw e;
    }
  },

  adoptOpenRepository: async () => {
    if (get().repoStatus) return;
    try {
      const result = await commands.getRepositoryStatus();
      // An error here means the backend has no repository open: stay on the
      // welcome screen.
      if (result.status === "ok" && !get().repoStatus) {
        set(
          { repoStatus: result.data, repoError: null },
          undefined,
          "gitOps:repo/adoptOpen",
        );
      }
    } catch (e) {
      console.error("Failed to query backend repository status:", e);
    }
  },

  refreshRepoStatus: async () => {
    const { repoStatus } = get();
    if (!repoStatus) return;

    try {
      const result = await commands.getRepositoryStatus();
      // Refreshed on every file change: keep the object when nothing moved, so
      // its many subscribers do not re-run for nothing.
      if (
        result.status === "ok" &&
        JSON.stringify(result.data) !== JSON.stringify(get().repoStatus)
      ) {
        set({ repoStatus: result.data }, undefined, "gitOps:repo/refreshOk");
      }
    } catch (e) {
      console.error("Failed to refresh status:", e);
    }
  },

  closeRepository: async () => {
    try {
      await commands.closeRepository();
    } catch (e) {
      console.error("Failed to close repository:", e);
      toast.error("Failed to close repository");
    }
    // Atomically reset all registered stores (gitOps, uiState, blade stores)
    resetAllStores();
    // Reset XState navigation FSM
    getNavigationActor().send({ type: "RESET_STACK" });
  },

  clearRepoError: () =>
    set({ repoError: null }, undefined, "gitOps:repo/clearError"),
});

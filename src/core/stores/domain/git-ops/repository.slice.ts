import type { StateCreator } from "zustand";
import { getNavigationActor } from "@/framework/layout/navigation/context";
import { confirm } from "@/framework/stores/confirm";
import { resetAllStores } from "@/framework/stores/registry";
import { toast, useToastStore } from "@/framework/stores/toast";
import type { RepoStatus } from "../../../../bindings";
import { commands } from "../../../../bindings";
import { useConventionalStore } from "../../../../extensions/conventional-commits/store";
import { getErrorMessage } from "../../../lib/errors";
import { queryClient } from "../../../lib/queryClient";
import type { GitOpsStore } from "./index";
import { trackRepository } from "./trackRepository";
import type { GitOpsMiddleware } from "./types";

export interface RepositorySlice {
  repoStatus: RepoStatus | null;
  repoIsLoading: boolean;
  repoError: string | null;

  /**
   * Rejects when the repository cannot be opened. The one already open stays
   * open then, in the backend as well as here. Resolves to false when the user
   * chose to stay on it because of unsaved input.
   */
  openRepository: (path: string) => Promise<boolean>;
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

/** Unsaved input does not survive leaving the repository: ask first. */
async function mayLeaveRepository(): Promise<boolean> {
  const { dirtyBladeIds } = getNavigationActor().getSnapshot().context;
  // Kept while its form is closed, so no blade can speak for it.
  const { description, body } = useConventionalStore.getState();
  if (!description && !body && Object.keys(dirtyBladeIds).length === 0)
    return true;
  return confirm({
    title: "Unsaved changes",
    description:
      "You have unsaved input that will be lost if you leave this repository.",
    confirmLabel: "Discard and leave",
    cancelLabel: "Stay",
    danger: true,
  });
}

/**
 * Nothing of the repository being left may survive: selections, lists, open
 * blades, or a "Push now" that would push the next repository.
 */
function forgetRepository() {
  resetAllStores();
  useToastStore.setState(({ toasts }) => ({
    toasts: toasts.filter((t) => !t.action),
  }));
}

/** Back to the root blade; the user has already agreed to lose the others. */
function resetNavigation() {
  const navigation = getNavigationActor();
  navigation.send({ type: "RESET_STACK" });
  navigation.send({ type: "CONFIRM_DISCARD" });
}

/**
 * Opening and closing take turns. Side by side, the answers could arrive in
 * another order than the backend switched, leaving the UI on one repository
 * while every command acts on the other.
 */
let lastTurn: Promise<unknown> = Promise.resolve();
let turns = 0;
async function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const start = async () => {
    try {
      return await run();
    } finally {
      turns--;
    }
  };
  const turn = turns++ === 0 ? start() : lastTurn.then(start);
  lastTurn = turn.catch(() => {});
  return turn;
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

  openRepository: (path: string) =>
    inTurn(async () => {
      const openPath = get().repoStatus?.repoPath;
      if (openPath && openPath !== path && !(await mayLeaveRepository())) {
        return false;
      }
      set(
        { repoIsLoading: true, repoError: null },
        undefined,
        "gitOps:repo/open",
      );
      try {
        const result = await commands.openRepository(path);
        if (result.status === "ok") {
          const previousPath = get().repoStatus?.repoPath;
          const isSwitch =
            !!previousPath && previousPath !== result.data.repoPath;
          if (isSwitch) forgetRepository();
          set(
            { repoStatus: result.data, repoIsLoading: false },
            undefined,
            "gitOps:repo/openOk",
          );
          if (previousPath !== result.data.repoPath) {
            void queryClient.resetQueries();
          }
          if (isSwitch) {
            resetNavigation();
            // The panels stay mounted, so nobody else reloads their lists.
            void Promise.allSettled([
              get().reloadBranchLists(),
              get().loadTags(),
              get().loadStashes(),
              get().loadWorktrees(),
              get().loadUndoInfo(),
              get().refreshGitflow(),
            ]);
          }
          return true;
        }
        const errorMsg = getErrorMessage(result.error);
        set(
          { repoError: errorMsg, repoIsLoading: false },
          undefined,
          "gitOps:repo/openFail",
        );
        throw new Error(errorMsg);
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
    }),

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

    const isCurrent = trackRepository(get, "status");
    try {
      const result = await commands.getRepositoryStatus();
      if (!isCurrent()) return;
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

  closeRepository: () =>
    inTurn(async () => {
      if (!(await mayLeaveRepository())) return;
      try {
        await commands.closeRepository();
      } catch (e) {
        console.error("Failed to close repository:", e);
        toast.error("Failed to close repository");
      }
      forgetRepository();
      resetNavigation();
    }),

  clearRepoError: () =>
    set({ repoError: null }, undefined, "gitOps:repo/clearError"),
});

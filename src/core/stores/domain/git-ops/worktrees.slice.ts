import type { StateCreator } from "zustand";
import { toast } from "@/framework/stores/toast";
import type { CreateWorktreeOptions, WorktreeInfo } from "../../../../bindings";
import { commands } from "../../../../bindings";
import { getErrorMessage } from "../../../lib/errors";
import type { GitOpsStore } from "./index";
import { trackFailure, trackRepository } from "./trackRepository";
import type { GitOpsMiddleware } from "./types";

export interface WorktreeSlice {
  worktreeList: WorktreeInfo[];
  worktreeIsLoading: boolean;
  /** False until the worktrees are known: an empty list means nothing before. */
  worktreesLoaded: boolean;
  /** Why the list could not be loaded. Reset whenever a reload starts. */
  worktreeError: string | null;
  /** Why the last create / delete failed. Survives list reloads. */
  worktreeMutationError: string | null;
  worktreeSelected: string | null;

  loadWorktrees: () => Promise<void>;
  createWorktree: (
    options: CreateWorktreeOptions,
  ) => Promise<WorktreeInfo | null>;
  deleteWorktree: (
    name: string,
    force: boolean,
    deleteBranch: boolean,
  ) => Promise<boolean>;
  selectWorktree: (name: string | null) => void;
  openInExplorer: (path: string) => Promise<void>;
  switchToWorktree: (path: string) => Promise<boolean>;
  clearWorktreeError: () => void;
}

export const createWorktreeSlice: StateCreator<
  GitOpsStore,
  GitOpsMiddleware,
  [],
  WorktreeSlice
> = (set, get) => ({
  worktreeList: [],
  worktreeIsLoading: false,
  worktreesLoaded: false,
  worktreeError: null,
  worktreeMutationError: null,
  worktreeSelected: null,

  loadWorktrees: async () => {
    set(
      { worktreeIsLoading: true, worktreeError: null },
      undefined,
      "gitOps:worktree/load",
    );
    const isSameRepository = trackRepository(get, "worktrees");
    const result = await commands.listWorktrees();
    if (!isSameRepository()) return;
    if (result.status === "ok") {
      set(
        {
          worktreeList: result.data,
          worktreeIsLoading: false,
          worktreesLoaded: true,
        },
        undefined,
        "gitOps:worktree/loadOk",
      );
    } else {
      set({
        worktreeError: getErrorMessage(result.error),
        worktreeIsLoading: false,
      });
    }
  },

  createWorktree: async (options) => {
    set(
      { worktreeIsLoading: true, worktreeMutationError: null },
      undefined,
      "gitOps:worktree/create",
    );
    const belongsElsewhere = trackFailure(get);
    const result = await commands.createWorktree(options);
    if (result.status === "ok") {
      await get().loadWorktrees();
      return result.data;
    }
    if (belongsElsewhere(result.error)) return null;
    set({
      worktreeMutationError: getErrorMessage(result.error),
      worktreeIsLoading: false,
    });
    return null;
  },

  deleteWorktree: async (name, force, deleteBranch) => {
    set(
      { worktreeIsLoading: true, worktreeMutationError: null },
      undefined,
      "gitOps:worktree/delete",
    );
    const belongsElsewhere = trackFailure(get);
    const result = await commands.deleteWorktree(name, force, deleteBranch);
    if (result.status === "ok") {
      await get().loadWorktrees();
      return true;
    }
    if (belongsElsewhere(result.error)) return false;
    set({
      worktreeMutationError: getErrorMessage(result.error),
      worktreeIsLoading: false,
    });
    return false;
  },

  selectWorktree: (name) =>
    set({ worktreeSelected: name }, undefined, "gitOps:worktree/select"),

  openInExplorer: async (path) => {
    try {
      const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
      await revealItemInDir(path);
    } catch (e) {
      toast.error(
        `Could not open the folder: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  },

  switchToWorktree: async (path) => {
    try {
      return await get().openRepository(path);
    } catch (e) {
      toast.error(
        `Could not switch to this worktree: ${e instanceof Error ? e.message : String(e)}`,
      );
      return false;
    }
  },

  clearWorktreeError: () =>
    set(
      { worktreeError: null, worktreeMutationError: null },
      undefined,
      "gitOps:worktree/clearError",
    ),
});

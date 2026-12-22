import type { StateCreator } from "zustand";
import type { StashEntry } from "../../../../bindings";
import { commands } from "../../../../bindings";
import { getErrorMessage } from "../../../lib/errors";
import type { GitOpsStore } from "./index";
import { trackFailure, trackRepository } from "./trackRepository";
import type { GitOpsMiddleware } from "./types";

export interface StashSlice {
  stashList: StashEntry[];
  stashIsLoading: boolean;
  /** False until the stashes are known: an empty list means nothing before. */
  stashesLoaded: boolean;
  stashError: string | null;

  loadStashes: () => Promise<void>;
  saveStash: (
    message: string | null,
    includeUntracked: boolean,
  ) => Promise<boolean>;
  // Stashes are addressed by oid: `stash@{n}` shifts whenever another stash is
  // saved or dropped, here or in a terminal.
  applyStash: (oid: string) => Promise<boolean>;
  popStash: (oid: string) => Promise<boolean>;
  dropStash: (oid: string) => Promise<boolean>;
  clearStashError: () => void;
}

export const createStashSlice: StateCreator<
  GitOpsStore,
  GitOpsMiddleware,
  [],
  StashSlice
> = (set, get) => {
  /** Whether the error is that of a load, and not of what the user did. */
  let isLoadError = false;

  /** Run a stash command; one that no longer exists leaves the list. */
  const onStash = async (
    oid: string,
    run: typeof commands.stashDrop,
  ): ReturnType<typeof commands.stashDrop> => {
    const result = await run(oid);
    if (result.status === "error" && result.error.type === "NotFound")
      await reload();
    return result;
  };

  // The history shows them too, and the file watcher does not see every change
  const reload = async () => {
    if (get().graphHeads) void get().loadGraph();
    await get().loadStashes();
  };

  return {
    stashList: [],
    stashIsLoading: false,
    stashesLoaded: false,
    stashError: null,

    loadStashes: async () => {
      // The list is refreshed at any time: that takes no other error away.
      set(
        {
          stashIsLoading: true,
          stashError: isLoadError ? null : get().stashError,
        },
        undefined,
        "gitOps:stash/load",
      );
      isLoadError = false;
      const isSameRepository = trackRepository(get, "stashes");
      const result = await commands.listStashes();
      if (!isSameRepository()) return;
      if (result.status === "ok") {
        set(
          {
            stashList: result.data,
            stashIsLoading: false,
            stashesLoaded: true,
          },
          undefined,
          "gitOps:stash/loadOk",
        );
      } else {
        isLoadError = true;
        set({
          stashError: getErrorMessage(result.error),
          stashIsLoading: false,
        });
      }
    },

    saveStash: async (message, includeUntracked) => {
      set(
        { stashIsLoading: true, stashError: null },
        undefined,
        "gitOps:stash/save",
      );
      const belongsElsewhere = trackFailure(get);
      const result = await commands.stashSave(message, includeUntracked);
      if (result.status === "ok") {
        await reload();
        return true;
      }
      if (belongsElsewhere(result.error)) return false;
      set({ stashError: getErrorMessage(result.error), stashIsLoading: false });
      return false;
    },

    applyStash: async (oid) => {
      set(
        { stashIsLoading: true, stashError: null },
        undefined,
        "gitOps:stash/apply",
      );
      const belongsElsewhere = trackFailure(get);
      const result = await onStash(oid, commands.stashApply);
      if (result.status === "ok") {
        set({ stashIsLoading: false }, undefined, "gitOps:stash/applyOk");
        return true;
      }
      if (belongsElsewhere(result.error)) return false;
      set({ stashError: getErrorMessage(result.error), stashIsLoading: false });
      return false;
    },

    popStash: async (oid) => {
      set(
        { stashIsLoading: true, stashError: null },
        undefined,
        "gitOps:stash/pop",
      );
      const belongsElsewhere = trackFailure(get);
      const result = await onStash(oid, commands.stashPop);
      if (result.status === "ok") {
        await reload();
        return true;
      }
      if (belongsElsewhere(result.error)) return false;
      set({ stashError: getErrorMessage(result.error), stashIsLoading: false });
      return false;
    },

    dropStash: async (oid) => {
      set(
        { stashIsLoading: true, stashError: null },
        undefined,
        "gitOps:stash/drop",
      );
      const belongsElsewhere = trackFailure(get);
      const result = await onStash(oid, commands.stashDrop);
      if (result.status === "ok") {
        await reload();
        return true;
      }
      if (belongsElsewhere(result.error)) return false;
      set({ stashError: getErrorMessage(result.error), stashIsLoading: false });
      return false;
    },

    clearStashError: () =>
      set({ stashError: null }, undefined, "gitOps:stash/clearError"),
  };
};

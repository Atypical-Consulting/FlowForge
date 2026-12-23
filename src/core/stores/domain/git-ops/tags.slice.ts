import type { StateCreator } from "zustand";
import type { TagInfo } from "../../../../bindings";
import { commands } from "../../../../bindings";
import { getErrorMessage } from "../../../lib/errors";
import type { GitOpsStore } from "./index";
import { trackFailure, trackRepository } from "./trackRepository";
import type { GitOpsMiddleware } from "./types";

export interface TagSlice {
  tagList: TagInfo[];
  tagIsLoading: boolean;
  /** False until the tags are known: an empty list means nothing before. */
  tagsLoaded: boolean;
  tagError: string | null;

  loadTags: () => Promise<void>;
  deleteTag: (name: string) => Promise<boolean>;
  clearTagError: () => void;
}

export const createTagSlice: StateCreator<
  GitOpsStore,
  GitOpsMiddleware,
  [],
  TagSlice
> = (set, get) => {
  /** Whether the error is that of a load, and not of what the user did. */
  let isLoadError = false;

  return {
    tagList: [],
    tagIsLoading: false,
    tagsLoaded: false,
    tagError: null,

    loadTags: async () => {
      // The list is refreshed at any time: that takes no other error away.
      set(
        { tagIsLoading: true, tagError: isLoadError ? null : get().tagError },
        undefined,
        "gitOps:tag/load",
      );
      isLoadError = false;
      const isSameRepository = trackRepository(get, "tags");
      const result = await commands.listTags();
      if (!isSameRepository()) return;
      if (result.status === "ok") {
        set(
          { tagList: result.data, tagIsLoading: false, tagsLoaded: true },
          undefined,
          "gitOps:tag/loadOk",
        );
      } else {
        isLoadError = true;
        set({ tagError: getErrorMessage(result.error), tagIsLoading: false });
      }
    },

    deleteTag: async (name: string) => {
      set(
        { tagIsLoading: true, tagError: null },
        undefined,
        "gitOps:tag/delete",
      );
      const belongsElsewhere = trackFailure(get);
      const result = await commands.deleteTag(name);
      if (result.status === "ok") {
        await get().loadTags();
        return true;
      }
      if (belongsElsewhere(result.error)) return false;
      isLoadError = false;
      set({ tagError: getErrorMessage(result.error), tagIsLoading: false });
      return false;
    },

    clearTagError: () =>
      set({ tagError: null }, undefined, "gitOps:tag/clearError"),
  };
};

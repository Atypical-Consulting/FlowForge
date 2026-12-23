import type { StateCreator } from "zustand";
import { toast } from "@/framework/stores/toast";
import type { UndoInfo } from "../../../../bindings";
import { commands } from "../../../../bindings";
import { getErrorMessage } from "../../../lib/errors";
import type { GitOpsStore } from "./index";
import { trackRepository } from "./trackRepository";
import type { GitOpsMiddleware } from "./types";

export interface UndoSlice {
  undoInfo: UndoInfo | null;
  undoIsLoading: boolean;
  undoIsUndoing: boolean;

  loadUndoInfo: () => Promise<void>;
  performUndo: () => Promise<boolean>;
}

export const createUndoSlice: StateCreator<
  GitOpsStore,
  GitOpsMiddleware,
  [],
  UndoSlice
> = (set, get) => ({
  undoInfo: null,
  undoIsLoading: false,
  undoIsUndoing: false,

  loadUndoInfo: async () => {
    set({ undoIsLoading: true }, undefined, "gitOps:undo/load");
    const isSameRepository = trackRepository(get, "undo");
    try {
      const result = await commands.getUndoInfo();
      if (!isSameRepository()) return;
      if (result.status === "ok") {
        set(
          { undoInfo: result.data, undoIsLoading: false },
          undefined,
          "gitOps:undo/loadOk",
        );
      } else {
        set({ undoInfo: null, undoIsLoading: false });
      }
    } catch (e) {
      console.error("Failed to load undo info:", e);
      set({ undoInfo: null, undoIsLoading: false });
    }
  },

  performUndo: async () => {
    const { undoInfo } = get();
    if (!undoInfo?.canUndo) return false;

    set({ undoIsUndoing: true }, undefined, "gitOps:undo/perform");
    try {
      const result = await commands.undoLastOperation();
      if (result.status === "ok") {
        await get().loadUndoInfo();
        set({ undoIsUndoing: false }, undefined, "gitOps:undo/performOk");
        return true;
      }
      set({ undoIsUndoing: false });
      toast.error(`Undo failed: ${getErrorMessage(result.error)}`);
      return false;
    } catch (e) {
      toast.error(`Undo failed: ${e instanceof Error ? e.message : String(e)}`);
      set({ undoIsUndoing: false });
      return false;
    }
  },
});

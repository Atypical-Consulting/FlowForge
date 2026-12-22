import type { StateCreator } from "zustand";
import { getStore } from "@/framework/stores/persistence/tauri";
import type { PreferencesStore } from "./index";
import type { PreferencesMiddleware } from "./types";

export interface DiffPreferences {
  viewMode: "inline" | "side-by-side";
  collapseUnchanged: boolean;
  contextLines: number;
}

const defaultDiffPreferences: DiffPreferences = {
  viewMode: "inline",
  collapseUnchanged: true,
  contextLines: 3,
};

function mergeDiffPreferences(
  saved: Partial<DiffPreferences>,
): DiffPreferences {
  return { ...defaultDiffPreferences, ...saved };
}

export interface DiffSlice {
  diffPreferences: DiffPreferences;
  setDiffViewMode: (mode: "inline" | "side-by-side") => Promise<void>;
  setDiffCollapseUnchanged: (collapse: boolean) => Promise<void>;
  initDiffPreferences: () => Promise<void>;
}

export const createDiffSlice: StateCreator<
  PreferencesStore,
  PreferencesMiddleware,
  [],
  DiffSlice
> = (set, get) => {
  const update = async (change: Partial<DiffPreferences>, action: string) => {
    // Before saving, or a second change would start from the old values.
    const diffPreferences = { ...get().diffPreferences, ...change };
    set({ diffPreferences }, false, `preferences:diff/${action}`);
    try {
      const store = await getStore();
      await store.set("diff-preferences", diffPreferences);
      await store.save();
    } catch (e) {
      console.error("Failed to save the diff preferences:", e);
    }
  };

  return {
    diffPreferences: defaultDiffPreferences,

    setDiffViewMode: (viewMode) => update({ viewMode }, "setViewMode"),

    setDiffCollapseUnchanged: (collapseUnchanged) =>
      update({ collapseUnchanged }, "setCollapseUnchanged"),

    initDiffPreferences: async () => {
      try {
        const store = await getStore();
        const saved =
          await store.get<Partial<DiffPreferences>>("diff-preferences");

        if (saved) {
          set(
            { diffPreferences: mergeDiffPreferences(saved) },
            false,
            "preferences:diff/init",
          );
        }
      } catch (e) {
        console.error("Failed to initialize diff preferences:", e);
      }
    },
  };
};

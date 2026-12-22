import type { StateCreator } from "zustand";
import { savePreference } from "@/framework/stores/persistence/save";
import { withDefaults } from "@/framework/stores/persistence/shape";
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
    await savePreference("diff-preferences", diffPreferences);
  };

  return {
    diffPreferences: defaultDiffPreferences,

    setDiffViewMode: (viewMode) => update({ viewMode }, "setViewMode"),

    setDiffCollapseUnchanged: (collapseUnchanged) =>
      update({ collapseUnchanged }, "setCollapseUnchanged"),

    initDiffPreferences: async () => {
      try {
        const store = await getStore();
        const saved = await store.get("diff-preferences");
        const diffPreferences = withDefaults(saved, defaultDiffPreferences);
        if (diffPreferences.viewMode !== "side-by-side")
          diffPreferences.viewMode = "inline";
        set({ diffPreferences }, false, "preferences:diff/init");
      } catch (e) {
        console.error("Failed to initialize diff preferences:", e);
      }
    },
  };
};

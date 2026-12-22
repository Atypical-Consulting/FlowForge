import type { StateCreator } from "zustand";
import {
  DEFAULT_PRESET_ID,
  getPresetById,
  type PresetId,
} from "@/framework/layout/layoutPresets";
import {
  isBoolean,
  isNumber,
  isString,
  listOf,
  recordOf,
  withDefaults,
} from "@/framework/stores/persistence/shape";
import { getStore } from "@/framework/stores/persistence/tauri";
import type { PreferencesStore } from "./index";
import type { PreferencesMiddleware } from "./types";

export interface LayoutState {
  activePreset: PresetId | "custom";
  panelSizes: Record<string, number>;
  hiddenPanels: string[];
  focusedPanel: string | null;
  /** Expanded (true) / collapsed (false) state of sidebar sections, keyed by section id. */
  sidebarSections: Record<string, boolean>;
  /** Width in pixels of a blade while it is beside the one it opened, by type. */
  bladeWidths: Record<string, number>;
}

const defaultLayoutState: LayoutState = {
  activePreset: DEFAULT_PRESET_ID,
  panelSizes: { sidebar: 20, blades: 80 },
  hiddenPanels: [],
  focusedPanel: null,
  sidebarSections: {},
  bladeWidths: {},
};

function mergeLayoutState(saved: Partial<LayoutState>): LayoutState {
  return {
    ...withDefaults(saved, defaultLayoutState),
    panelSizes: {
      ...defaultLayoutState.panelSizes,
      ...recordOf(saved.panelSizes, isNumber),
    },
    hiddenPanels: listOf(saved.hiddenPanels, isString),
    // Focus mode is a momentary state, not a layout to restart in.
    focusedPanel: null,
    sidebarSections: recordOf(saved.sidebarSections, isBoolean),
    bladeWidths: recordOf(saved.bladeWidths, isNumber),
  };
}

async function persistLayoutState(state: LayoutState): Promise<void> {
  const store = await getStore();
  await store.set("layout", state);
  await store.save();
}

export interface LayoutSlice {
  layoutState: LayoutState;
  setActivePreset: (presetId: PresetId) => Promise<void>;
  setPanelSizes: (sizes: Record<string, number>) => Promise<void>;
  togglePanel: (panelId: string) => Promise<void>;
  /** Remember whether a sidebar section is expanded; applied immediately, persisted in the background. */
  setSidebarSectionOpen: (sectionId: string, open: boolean) => Promise<void>;
  /** Remember the width of a blade type; null goes back to the automatic one. */
  setBladeWidth: (bladeType: string, width: number | null) => Promise<void>;
  enterFocusMode: (panelId: string) => void;
  exitFocusMode: () => void;
  resetLayout: () => Promise<void>;
  initLayout: () => Promise<void>;
}

export const createLayoutSlice: StateCreator<
  PreferencesStore,
  PreferencesMiddleware,
  [],
  LayoutSlice
> = (set, get) => ({
  layoutState: defaultLayoutState,

  setActivePreset: async (presetId) => {
    try {
      const preset = getPresetById(presetId);
      if (!preset) return;

      const allPanels = ["sidebar", "blades"];
      const hiddenPanels = allPanels.filter(
        (p) => !preset.visiblePanels.includes(p),
      );

      const newState: LayoutState = {
        activePreset: presetId,
        panelSizes: { ...preset.layout },
        hiddenPanels,
        focusedPanel: null,
        sidebarSections: get().layoutState.sidebarSections,
        bladeWidths: get().layoutState.bladeWidths,
      };

      set({ layoutState: newState }, false, "preferences:layout/setPreset");
      await persistLayoutState(newState);
    } catch (e) {
      console.error("Failed to set active preset:", e);
    }
  },

  setPanelSizes: async (sizes) => {
    const current = get().layoutState;
    const visible = current.hiddenPanels.filter((p) => p !== "sidebar");
    const newState: LayoutState = {
      ...current,
      activePreset: "custom",
      focusedPanel: null,
      // Dragged shut: hide it and keep the size it must reopen with.
      ...(sizes.sidebar === 0
        ? { hiddenPanels: [...visible, "sidebar"] }
        : { hiddenPanels: visible, panelSizes: sizes }),
    };
    set({ layoutState: newState }, false, "preferences:layout/setPanelSizes");
    try {
      await persistLayoutState(newState);
    } catch (e) {
      console.error("Failed to set panel sizes:", e);
    }
  },

  togglePanel: async (panelId) => {
    const current = get().layoutState;
    // An expanded blade hides the other panels without listing them.
    const isHidden =
      current.hiddenPanels.includes(panelId) ||
      (current.focusedPanel !== null && current.focusedPanel !== panelId);
    const newState: LayoutState = {
      ...current,
      activePreset: "custom",
      focusedPanel: null,
      hiddenPanels: isHidden
        ? current.hiddenPanels.filter((p) => p !== panelId)
        : [...current.hiddenPanels, panelId],
    };
    set({ layoutState: newState }, false, "preferences:layout/togglePanel");
    try {
      await persistLayoutState(newState);
    } catch (e) {
      console.error("Failed to persist panel visibility:", e);
    }
  },

  setSidebarSectionOpen: async (sectionId, open) => {
    const current = get().layoutState;
    if (current.sidebarSections[sectionId] === open) return;

    const newState: LayoutState = {
      ...current,
      sidebarSections: { ...current.sidebarSections, [sectionId]: open },
    };

    // Update synchronously so the controlled <details> never lags behind the DOM.
    set(
      { layoutState: newState },
      false,
      "preferences:layout/setSidebarSectionOpen",
    );

    try {
      await persistLayoutState(newState);
    } catch (e) {
      console.error("Failed to persist sidebar section state:", e);
    }
  },

  setBladeWidth: async (bladeType, width) => {
    const current = get().layoutState;
    const { [bladeType]: _, ...others } = current.bladeWidths;
    const newState: LayoutState = {
      ...current,
      bladeWidths: width === null ? others : { ...others, [bladeType]: width },
    };
    set({ layoutState: newState }, false, "preferences:layout/setBladeWidth");
    try {
      await persistLayoutState(newState);
    } catch (e) {
      console.error("Failed to persist blade width:", e);
    }
  },

  enterFocusMode: (panelId) => {
    set(
      {
        layoutState: {
          ...get().layoutState,
          focusedPanel: panelId,
        },
      },
      false,
      "preferences:layout/enterFocusMode",
    );
  },

  exitFocusMode: () => {
    set(
      {
        layoutState: {
          ...get().layoutState,
          focusedPanel: null,
        },
      },
      false,
      "preferences:layout/exitFocusMode",
    );
  },

  resetLayout: async () => {
    try {
      set(
        { layoutState: { ...defaultLayoutState } },
        false,
        "preferences:layout/reset",
      );
      await persistLayoutState(defaultLayoutState);
    } catch (e) {
      console.error("Failed to reset layout:", e);
    }
  },

  initLayout: async () => {
    try {
      const store = await getStore();
      const saved = await store.get<Partial<LayoutState>>("layout");

      if (saved) {
        set(
          { layoutState: mergeLayoutState(saved) },
          false,
          "preferences:layout/init",
        );
      }
    } catch (e) {
      console.error("Failed to initialize layout preferences:", e);
    }
  },
});

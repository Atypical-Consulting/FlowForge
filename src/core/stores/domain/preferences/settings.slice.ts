import type { StateCreator } from "zustand";
import { getStore } from "@/framework/stores/persistence/tauri";
import { toast } from "@/framework/stores/toast";
import type { GraphScope } from "../../../../bindings";
import {
  applyWindowDecorations,
  type WindowDecorationsMode,
} from "../../../lib/windowDecorations";
import type { PreferencesStore } from "./index";
import type { PreferencesMiddleware } from "./types";

export type SettingsCategory =
  | "general"
  | "git"
  | "appearance"
  | "integrations"
  | "review"
  | "toolbar";

export interface GeneralSettings {
  defaultTab: "changes" | "history";
}

export interface GitSettings {
  defaultRemote: string;
  autoFetchInterval: number | null;
}

export interface IntegrationsSettings {
  editor: string;
  terminal: string;
}

export interface ToolbarSettings {
  /** Action IDs the user has explicitly hidden from the toolbar */
  hiddenActions: string[];
}

export interface WindowSettings {
  /**
   * Client-side title bar policy. `auto` defers to the Rust runtime detection
   * (hidden on tiling Wayland compositors, shown elsewhere).
   */
  decorations: WindowDecorationsMode;
}

/** How the history table is set up. */
export interface HistorySettings {
  scope: GraphScope;
  /** Widths the user chose, by column. */
  columnWidths: Partial<Record<HistoryColumn, number>>;
}

export type HistoryColumn = "graph" | "author" | "date" | "hash";

export interface Settings {
  general: GeneralSettings;
  git: GitSettings;
  integrations: IntegrationsSettings;
  toolbar: ToolbarSettings;
  window: WindowSettings;
  history: HistorySettings;
}

const defaultSettings: Settings = {
  general: {
    defaultTab: "changes",
  },
  git: {
    defaultRemote: "origin",
    autoFetchInterval: null,
  },
  integrations: {
    editor: "",
    terminal: "",
  },
  toolbar: {
    hiddenActions: [],
  },
  window: {
    decorations: "auto",
  },
  history: {
    scope: "all",
    columnWidths: {},
  },
};

function mergeSettings(saved: Partial<Settings>): Settings {
  const general = { ...defaultSettings.general, ...saved.general };
  // The history used to have two views, "history" (a list) and "topology".
  if ((general.defaultTab as string) === "topology")
    general.defaultTab = "history";
  return {
    general,
    git: { ...defaultSettings.git, ...saved.git },
    integrations: { ...defaultSettings.integrations, ...saved.integrations },
    toolbar: { ...defaultSettings.toolbar, ...saved.toolbar },
    window: { ...defaultSettings.window, ...saved.window },
    history: { ...defaultSettings.history, ...saved.history },
  };
}

/** Writes read the saved blob before changing it: run them one after another. */
let settingsQueue: Promise<unknown> = Promise.resolve();
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = settingsQueue.then(task);
  settingsQueue = run.catch(() => {});
  return run;
}

export interface SettingsSlice {
  settingsActiveCategory: SettingsCategory;
  settingsData: Settings;
  setSettingsCategory: (category: SettingsCategory) => void;
  updateSetting: <C extends keyof Settings>(
    category: C,
    key: keyof Settings[C],
    value: Settings[C][keyof Settings[C]],
  ) => Promise<void>;
  /** Persist the title bar preference and apply it to the window right away. */
  setWindowDecorations: (mode: WindowDecorationsMode) => Promise<void>;
  initSettings: () => Promise<void>;
}

export const createSettingsSlice: StateCreator<
  PreferencesStore,
  PreferencesMiddleware,
  [],
  SettingsSlice
> = (set, get) => ({
  settingsActiveCategory: "general",
  settingsData: defaultSettings,

  setSettingsCategory: (category) =>
    set(
      { settingsActiveCategory: category },
      false,
      "preferences:settings/setCategory",
    ),

  updateSetting: async (category, key, value) => {
    // Show the change at once: text fields are bound to this state, and lose
    // characters if it lags behind the typing.
    set(
      ({ settingsData }) => ({
        settingsData: {
          ...settingsData,
          [category]: { ...settingsData[category], [key]: value },
        },
      }),
      false,
      "preferences:settings/update",
    );
    try {
      await enqueue(async () => {
        const store = await getStore();
        // Merge against the persisted value rather than in-memory state: if
        // init has not hydrated settingsData yet, writing the latter would
        // clobber the settings that have not been loaded.
        const saved = mergeSettings(
          (await store.get<Partial<Settings>>("settings")) ?? {},
        );
        await store.set("settings", {
          ...saved,
          [category]: { ...saved[category], [key]: value },
        });
        await store.save();
      });
    } catch (e) {
      console.error("Failed to update setting:", e);
      toast.error("This setting could not be saved");
    }
  },

  setWindowDecorations: async (mode) => {
    await get().updateSetting("window", "decorations", mode);
    try {
      await applyWindowDecorations(mode);
    } catch (e) {
      console.error("Failed to apply window decorations:", e);
    }
  },

  initSettings: async () => {
    try {
      const saved = await enqueue(async () =>
        (await getStore()).get<Partial<Settings>>("settings"),
      );

      if (saved) {
        set(
          { settingsData: mergeSettings(saved) },
          false,
          "preferences:settings/init",
        );
      }
    } catch (e) {
      console.error("Failed to initialize settings:", e);
    }
  },
});

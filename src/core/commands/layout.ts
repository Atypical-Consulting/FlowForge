import {
  ArrowLeft,
  ArrowRight,
  Maximize2,
  PanelLeft,
  RotateCcw,
} from "lucide-react";
import { registerCommand } from "@/framework/command-palette/commandRegistry";
import { LAYOUT_PRESETS } from "@/framework/layout/layoutPresets";
import { focusAdjacentBlade } from "@/framework/layout/useBladeFocus";
import { useGitOpsStore as useRepositoryStore } from "../stores/domain/git-ops";
import { usePreferencesStore } from "../stores/domain/preferences";

// Register one command per layout preset
for (const preset of LAYOUT_PRESETS) {
  registerCommand({
    id: `layout-preset-${preset.id}`,
    title: `Layout: ${preset.label}`,
    description: preset.description,
    category: "Navigation",
    icon: preset.icon,
    action: () => {
      usePreferencesStore.getState().setActivePreset(preset.id);
    },
  });
}

registerCommand({
  id: "toggle-sidebar",
  title: "Toggle Sidebar",
  description: "Show or hide the sidebar panel",
  category: "Navigation",
  icon: PanelLeft,
  shortcut: "mod+\\",
  action: () => {
    usePreferencesStore.getState().togglePanel("sidebar");
  },
  enabled: () => !!useRepositoryStore.getState().repoStatus,
});

registerCommand({
  id: "reset-layout",
  title: "Reset Layout to Default",
  description: "Reset the workspace layout to the default Review preset",
  category: "Navigation",
  icon: RotateCcw,
  action: () => {
    usePreferencesStore.getState().resetLayout();
  },
});

for (const [id, title, shortcut, icon, direction] of [
  ["previous", "Previous", "alt+left", ArrowLeft, -1],
  ["next", "Next", "alt+right", ArrowRight, 1],
] as const) {
  registerCommand({
    id: `focus-${id}-blade`,
    title: `Go to ${title} Blade`,
    description: `Move the focus to the ${id} blade or collapsed strip`,
    category: "Navigation",
    shortcut,
    icon,
    // Once the palette has given the focus back.
    action: () => {
      requestAnimationFrame(() => focusAdjacentBlade(direction));
    },
    enabled: () => !!useRepositoryStore.getState().repoStatus,
  });
}

registerCommand({
  id: "toggle-focus-mode",
  title: "Expand or Restore Blade",
  description: "Give the open blade the whole window, or go back",
  category: "Navigation",
  keywords: ["focus mode", "maximize"],
  icon: Maximize2,
  action: () => {
    const { layoutState, enterFocusMode, exitFocusMode } =
      usePreferencesStore.getState();
    if (layoutState.focusedPanel) {
      exitFocusMode();
    } else {
      enterFocusMode("blades");
    }
  },
  enabled: () => !!useRepositoryStore.getState().repoStatus,
});

/**
 * Core toolbar action registrations.
 *
 * This file is a side-effect barrel — importing it registers all core toolbar
 * actions via useToolbarRegistry.getState().registerMany().
 *
 * Actions for repository, branches, sync, and diff are now registered by their
 * respective extensions under src/extensions/.
 *
 * Import this file at app startup (e.g., from App.tsx or commands/index.ts).
 */

import { Search } from "lucide-react";
import { usePaletteStore as useCommandPaletteStore } from "@/framework/command-palette/paletteStore";
import type { ToolbarAction } from "@/framework/extension-system/toolbarRegistry";
import { useToolbarRegistry } from "@/framework/extension-system/toolbarRegistry";

// --- Core Actions ---

const coreActions: ToolbarAction[] = [
  // ──────────────────────────────────────────────
  // App group
  // ──────────────────────────────────────────────

  {
    id: "tb:command-palette",
    label: "Command Palette",
    icon: Search,
    group: "app",
    priority: 80,
    commandId: "command-palette",
    source: "core",
    execute: () => {
      useCommandPaletteStore.getState().togglePalette();
    },
  },
];

// --- Register all core actions in a single batch ---

useToolbarRegistry.getState().registerMany(coreActions);

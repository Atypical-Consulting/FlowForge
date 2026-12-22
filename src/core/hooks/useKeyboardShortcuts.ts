import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useHotkeys } from "react-hotkeys-hook";
import { executeCommand } from "@/framework/command-palette/commandRegistry";
import { usePaletteStore as useCommandPaletteStore } from "@/framework/command-palette/paletteStore";
import { openBlade } from "@/framework/layout/bladeOpener";
import { useBladeRegistry } from "@/framework/layout/bladeRegistry";
import { getNavigationActor } from "@/framework/layout/navigation/context";
import { focusAdjacentBlade } from "@/framework/layout/useBladeFocus";
import { toast } from "@/framework/stores/toast";
import { commands } from "../../bindings";
import { confirmConflicts } from "../lib/confirmConflicts";
import { orThrow } from "../lib/orThrow";
import { INDEX_SCOPE } from "../lib/queryClient";
import { runSync } from "../lib/syncRemote";
import { showTopologyView } from "../lib/topologyNavigation";
import {
  useGitOpsStore as useRepositoryStore,
  useGitOpsStore as useTopologyStore,
} from "../stores/domain/git-ops";
import { pinRepository } from "../stores/domain/git-ops/trackRepository";
import { usePreferencesStore } from "../stores/domain/preferences";
import { useUIStore } from "../stores/domain/ui-state";

const ASCII = /^[ -~]$/;

const PALETTE_KEYS = ["mod+k", "mod+shift+p"];

/** The app is inert while a dialog or the command palette covers it. */
function isBehindOverlay(keys: string): boolean {
  if (document.querySelector('[aria-modal="true"]')) return true;
  return (
    useCommandPaletteStore.getState().paletteIsOpen &&
    !PALETTE_KEYS.includes(keys)
  );
}

/**
 * `useHotkeys` matching what the user typed rather than the physical key, so
 * the shortcuts follow the labels on AZERTY, QWERTZ, Dvorak... The physical key
 * is only a fallback: digits on AZERTY, letters on a non-Latin layout.
 */
function useShortcut(
  keys: string,
  handler: (e: KeyboardEvent) => void,
  { enabled = true }: { enabled?: boolean } = {},
) {
  const key = keys.slice(keys.lastIndexOf("+") + 1);
  const hasModifier = keys.startsWith("mod+");
  useHotkeys(keys, handler, {
    enabled,
    preventDefault: keys.includes("+"),
    // Bare keys belong to the focused field; combinations never type anything.
    // The library also counts a menu item as one: after a menu is closed the
    // focus is back on the menu bar, where only an open menu needs the keys.
    enableOnFormTags: hasModifier || ["menuitem"],
    enableOnContentEditable: hasModifier,
    // Before the diff editor, which keeps Cmd/Ctrl+K for combinations of its own.
    eventListenerOptions: { capture: PALETTE_KEYS.includes(keys) },
    useKey: true,
    // The default delimiter would split "mod+," in two.
    delimiter: "|",
    ignoreEventWhen: (e) =>
      // Holding a combination down is one request, not many.
      (hasModifier && e.repeat) ||
      (/^[a-z]$/.test(key) &&
        ASCII.test(e.key) &&
        e.key.toLowerCase() !== key) ||
      (!hasModifier && !!document.querySelector('[role="menu"]')) ||
      isBehindOverlay(keys),
  });
}

/**
 * Keyboard shortcuts for common Git operations.
 *
 * The hints displayed in menus, tooltips and the command palette come from
 * the `shortcut` declared on each command in the command registry -- keep the
 * bindings below and those declarations in sync.
 *
 * Shortcuts:
 * - Cmd/Ctrl+N: New repository
 * - Cmd/Ctrl+O: Open repository
 * - Cmd/Ctrl+Shift+O: Clone repository
 * - Cmd/Ctrl+,: Open settings
 * - Cmd/Ctrl+Shift+A: Stage all files
 * - Cmd/Ctrl+K: Open command palette (the advertised shortcut)
 * - Cmd/Ctrl+Shift+P: Open command palette (unadvertised VS Code-style alias)
 * - Cmd/Ctrl+Shift+U: Push (Upload)
 * - Cmd/Ctrl+Shift+L: Pull (L for "pull Latest")
 * - Cmd/Ctrl+Shift+F: Fetch
 * - Cmd/Ctrl+Shift+M: Toggle amend commit
 * - Cmd/Ctrl+\: Toggle sidebar visibility
 * - Cmd/Ctrl+1 / Cmd/Ctrl+2: Show changes / history
 * - Cmd/Ctrl+B: Show branches
 * - Cmd/Ctrl+Shift+N: New branch
 * - Escape: Restore the expanded diff, else exit focus mode, else pop blade
 * - Backspace: Pop blade (navigate back)
 * - Alt+Left / Alt+Right: Move the focus to the previous / next blade
 */
export function useKeyboardShortcuts() {
  const queryClient = useQueryClient();
  const { repoStatus: status } = useRepositoryStore();

  // Stage all mutation
  const stageAllMutation = useMutation({
    scope: INDEX_SCOPE,
    mutationFn: async (pinned: () => void) => {
      pinned();
      if (!(await confirmConflicts())) return false;
      pinned();
      await orThrow(commands.stageAll());
      return true;
    },
    onSuccess: (isStaged) => {
      if (!isStaged) return;
      toast.success("Staged all files");
      queryClient.invalidateQueries({ queryKey: ["stagingStatus"] });
    },
    onError: (error) => {
      toast.error(`Failed to stage: ${error.message}`);
    },
  });

  // Open repo shortcut - dispatches custom event
  useShortcut("mod+o", () => {
    document.dispatchEvent(new CustomEvent("open-repository-dialog"));
  });

  // Settings shortcut
  useShortcut("mod+,", () => {
    openBlade("settings", {} as Record<string, never>);
  });

  // Stage all shortcut - only when repo is open
  useShortcut(
    "mod+shift+a",
    () => {
      if (status) {
        stageAllMutation.mutate(pinRepository(useRepositoryStore.getState));
      }
    },
    { enabled: !!status },
  );

  // Push shortcut (Upload mnemonic)
  useShortcut(
    "mod+shift+u",
    () => {
      if (status) {
        void runSync("push");
      }
    },
    { enabled: !!status },
  );

  // Pull shortcut (using L for "Latest")
  useShortcut(
    "mod+shift+l",
    () => {
      if (status) {
        void runSync("pull");
      }
    },
    { enabled: !!status },
  );

  // Fetch shortcut
  useShortcut(
    "mod+shift+f",
    () => {
      if (status) {
        void runSync("fetch");
      }
    },
    { enabled: !!status },
  );

  // Toggle amend shortcut
  useShortcut(
    "mod+shift+m",
    () => {
      if (status) {
        document.dispatchEvent(new CustomEvent("toggle-amend"));
      }
    },
    { enabled: !!status },
  );

  // Command palette alias (VS Code muscle memory); not shown in the UI
  useShortcut("mod+shift+p", () => {
    useCommandPaletteStore.getState().togglePalette();
  });

  // Command palette shortcut (the one advertised by the "command-palette" command)
  useShortcut("mod+k", () => {
    useCommandPaletteStore.getState().togglePalette();
  });

  // Escape - exit focus mode or close current blade (pop blade stack)
  useShortcut("escape", () => {
    // Priority 1: the diff of Changes goes back beside the list
    const { stagingDiffExpanded, setStagingDiffExpanded } =
      useUIStore.getState();
    if (stagingDiffExpanded) {
      setStagingDiffExpanded(false);
      return;
    }

    // Priority 2: Exit focus mode if active
    const { layoutState, exitFocusMode } = usePreferencesStore.getState();
    if (layoutState.focusedPanel) {
      exitFocusMode();
      return;
    }

    // Priority 3: Pop blade stack
    getNavigationActor().send({ type: "POP_BLADE" });
  });

  // Backspace - navigate back (pop blade stack)
  useShortcut("backspace", () => {
    getNavigationActor().send({ type: "POP_BLADE" });
  });

  // Move between the blades on screen and their collapsed strips
  useShortcut("alt+left", () => focusAdjacentBlade(-1));
  useShortcut("alt+right", () => focusAdjacentBlade(1));

  // New Repository shortcut
  useShortcut("mod+n", () => {
    executeCommand("ext:init-repo:init-repository");
  });

  // Clone Repository shortcut
  useShortcut("mod+shift+o", () => {
    executeCommand("ext:repository:clone-repository");
  });

  // Toggle sidebar visibility
  useShortcut(
    "mod+\\",
    () => {
      if (status) {
        usePreferencesStore.getState().togglePanel("sidebar");
      }
    },
    { enabled: !!status },
  );

  // Show Changes (staging) shortcut
  useShortcut(
    "mod+1",
    () => {
      if (status) {
        getNavigationActor().send({
          type: "SWITCH_WORKFLOW",
          workflow: "staging",
        });
      }
    },
    { enabled: !!status },
  );

  // Show History (topology) shortcut -- only when topology extension is active
  useShortcut(
    "mod+2",
    () => {
      if (status) {
        showTopologyView("history");
      }
    },
    { enabled: !!status },
  );

  // Show Branches shortcut
  useShortcut(
    "mod+b",
    () => {
      if (status) {
        executeCommand("ext:branches:show-branches");
      }
    },
    { enabled: !!status },
  );

  // New Branch shortcut
  useShortcut(
    "mod+shift+n",
    () => {
      if (status) {
        executeCommand("ext:branches:create-branch");
      }
    },
    { enabled: !!status },
  );

  // Enter - open details for selected commit in topology (only when extension active)
  useShortcut(
    "enter",
    (e) => {
      // Enter on a focused control activates that control.
      const target = e.target as Element | null;
      if (target?.closest('button, a, [role="button"]')) return;
      if (!useBladeRegistry.getState().items.has("topology-graph")) return;
      const ctx = getNavigationActor().getSnapshot().context;
      const topologyStore = useTopologyStore.getState();
      if (
        ctx.activeWorkflow === "topology" &&
        topologyStore.topologySelectedCommit &&
        ctx.bladeStack.length === 1
      ) {
        openBlade("commit-details", {
          oid: topologyStore.topologySelectedCommit,
        });
      }
    },
    { enabled: !!status },
  );
}

// Re-export from framework for backward compatibility
export { formatShortcut } from "@/framework/command-palette/formatShortcut";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Channel } from "@tauri-apps/api/core";
import { useHotkeys } from "react-hotkeys-hook";
import { executeCommand } from "@/framework/command-palette/commandRegistry";
import { usePaletteStore as useCommandPaletteStore } from "@/framework/command-palette/paletteStore";
import { openBlade } from "@/framework/layout/bladeOpener";
import { useBladeRegistry } from "@/framework/layout/bladeRegistry";
import { getNavigationActor } from "@/framework/layout/navigation/context";
import { toast } from "@/framework/stores/toast";
import { commands, type SyncProgress } from "../../bindings";
import {
  describeSyncResult,
  formatSyncException,
} from "../../extensions/sync/lib/syncMessages";
import { getErrorMessage } from "../lib/errors";
import { showTopologyView } from "../lib/topologyNavigation";
import {
  useGitOpsStore as useRepositoryStore,
  useGitOpsStore as useTopologyStore,
} from "../stores/domain/git-ops";
import { usePreferencesStore } from "../stores/domain/preferences";

/** The "Default remote" setting. */
export function getDefaultRemote(): string {
  const { settingsData } = usePreferencesStore.getState();
  return settingsData.git.defaultRemote.trim() || "origin";
}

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
    preventDefault: hasModifier,
    // Bare keys belong to the focused field; combinations never type anything.
    // The library also counts a menu item as one: after a menu is closed the
    // focus is back on the menu bar, where only an open menu needs the keys.
    enableOnFormTags: hasModifier || ["menuitem"],
    enableOnContentEditable: hasModifier,
    useKey: true,
    // The default delimiter would split "mod+," in two.
    delimiter: "|",
    ignoreEventWhen: (e) =>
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
 * - Escape: Exit focus mode (if active), else pop blade
 * - Backspace: Pop blade (navigate back)
 */
export function useKeyboardShortcuts() {
  const queryClient = useQueryClient();
  const { repoStatus: status } = useRepositoryStore();

  // Stage all mutation
  const stageAllMutation = useMutation({
    mutationFn: async () => {
      const result = await commands.stageAll();
      if (result.status === "error")
        throw new Error(getErrorMessage(result.error));
    },
    onSuccess: () => {
      toast.success("Staged all changes");
      queryClient.invalidateQueries({ queryKey: ["stagingStatus"] });
    },
    onError: (error) => {
      toast.error(`Failed to stage: ${error.message}`);
    },
  });

  // Push mutation
  const pushMutation = useMutation({
    mutationFn: () => {
      const channel = new Channel<SyncProgress>();
      return commands.pushToRemote(getDefaultRemote(), channel);
    },
    onSuccess: (result) => {
      const outcome = describeSyncResult("push", result, getDefaultRemote());
      if (!outcome.ok) {
        toast.error(outcome.message);
        return;
      }
      toast.success(outcome.message);
      queryClient.invalidateQueries({ queryKey: ["commitHistory"] });
    },
    onError: (error) => {
      toast.error(formatSyncException("push", error), {
        label: "Retry",
        onClick: () => pushMutation.mutate(),
      });
    },
  });

  // Pull mutation
  const pullMutation = useMutation({
    mutationFn: () => {
      const channel = new Channel<SyncProgress>();
      return commands.pullFromRemote(getDefaultRemote(), channel);
    },
    onSuccess: (result) => {
      const outcome = describeSyncResult("pull", result, getDefaultRemote());
      if (!outcome.ok) {
        toast.error(outcome.message);
        return;
      }
      toast.success(outcome.message);
      queryClient.invalidateQueries({ queryKey: ["commitHistory"] });
      queryClient.invalidateQueries({ queryKey: ["stagingStatus"] });
    },
    onError: (error) => {
      toast.error(formatSyncException("pull", error), {
        label: "Retry",
        onClick: () => pullMutation.mutate(),
      });
    },
  });

  // Fetch mutation
  const fetchMutation = useMutation({
    mutationFn: () => {
      const channel = new Channel<SyncProgress>();
      return commands.fetchFromRemote(getDefaultRemote(), channel);
    },
    onSuccess: (result) => {
      const outcome = describeSyncResult("fetch", result, getDefaultRemote());
      if (!outcome.ok) {
        toast.error(outcome.message);
        return;
      }
      toast.success(outcome.message);
      queryClient.invalidateQueries({ queryKey: ["commitHistory"] });
    },
    onError: (error) => {
      toast.error(formatSyncException("fetch", error), {
        label: "Retry",
        onClick: () => fetchMutation.mutate(),
      });
    },
  });

  // One sync at a time: holding the keys down repeats the shortcut.
  const isSyncing =
    pushMutation.isPending || pullMutation.isPending || fetchMutation.isPending;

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
        stageAllMutation.mutate();
      }
    },
    { enabled: !!status },
  );

  // Push shortcut (Upload mnemonic)
  useShortcut(
    "mod+shift+u",
    () => {
      if (status && !isSyncing) {
        pushMutation.mutate();
      }
    },
    { enabled: !!status },
  );

  // Pull shortcut (using L for "Latest")
  useShortcut(
    "mod+shift+l",
    () => {
      if (status && !isSyncing) {
        pullMutation.mutate();
      }
    },
    { enabled: !!status },
  );

  // Fetch shortcut
  useShortcut(
    "mod+shift+f",
    () => {
      if (status && !isSyncing) {
        fetchMutation.mutate();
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
    // Priority 1: Exit focus mode if active
    const { layoutState, exitFocusMode } = usePreferencesStore.getState();
    if (layoutState.focusedPanel) {
      exitFocusMode();
      return;
    }

    // Priority 2: Pop blade stack
    getNavigationActor().send({ type: "POP_BLADE" });
  });

  // Backspace - navigate back (pop blade stack)
  useShortcut("backspace", () => {
    getNavigationActor().send({ type: "POP_BLADE" });
  });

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

  // Return loading states for UI feedback
  return {
    isStaging: stageAllMutation.isPending,
    isPushing: pushMutation.isPending,
    isPulling: pullMutation.isPending,
    isFetching: fetchMutation.isPending,
  };
}

// Re-export from framework for backward compatibility
export { formatShortcut } from "@/framework/command-palette/formatShortcut";

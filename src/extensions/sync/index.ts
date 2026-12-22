import { Channel } from "@tauri-apps/api/core";
import {
  ArrowDown,
  ArrowUp,
  CloudDownload,
  FileCheck,
  RotateCcw,
  Undo2,
} from "lucide-react";
import { gitHookBus } from "@/core/services/gitHookBus";
import type { ExtensionAPI } from "@/framework/extension-system/ExtensionAPI";
import { useToolbarRegistry } from "@/framework/extension-system/toolbarRegistry";
import { confirm } from "@/framework/stores/confirm";
import { toast } from "@/framework/stores/toast";
import type { SyncProgress } from "../../bindings";
import { commands as tauriCommands } from "../../bindings";
import { getErrorMessage } from "../../core/lib/errors";
import { queryClient } from "../../core/lib/queryClient";
import {
  isRepositoryOpen,
  useGitOpsStore as useRepositoryStore,
} from "../../core/stores/domain/git-ops";
import {
  describeSyncResult,
  formatSyncException,
  type SyncOperation,
} from "./lib/syncMessages";

/** The sync operation in progress. They share refs, so only one runs at a time. */
let running: SyncOperation | null = null;

const whenRepoOpen = isRepositoryOpen;

const SYNC_COMMANDS = {
  push: tauriCommands.pushToRemote,
  pull: tauriCommands.pullFromRemote,
  fetch: tauriCommands.fetchFromRemote,
} as const;

/** `origin` when it exists, like git; otherwise the first configured remote. */
async function getDefaultRemote(): Promise<string> {
  const remotes = await tauriCommands.getRemotes();
  if (remotes.status === "error") return "origin";
  const names = remotes.data.map((r) => r.name);
  return names.includes("origin") ? "origin" : (names[0] ?? "origin");
}

/**
 * Run a sync operation against the default remote and toast its outcome.
 *
 * The toast text comes from the backend result (branch, remote, counts), so
 * it stays correct even when the toolbar's branch display is stale.
 * On success the matching hook is emitted so the panels refresh.
 */
async function runSync(operation: SyncOperation): Promise<void> {
  if (running) {
    toast.info(`Wait for the running ${running} to finish`);
    return;
  }
  running = operation;
  useToolbarRegistry.getState().refreshVisibility();
  try {
    const remote = await getDefaultRemote();
    const channel = new Channel<SyncProgress>();
    const result = await SYNC_COMMANDS[operation](remote, channel);
    const outcome = describeSyncResult(operation, result, remote);
    if (outcome.ok) {
      toast.success(outcome.message);
      gitHookBus.emitDid(operation);
    } else {
      toast.error(outcome.message);
    }
  } catch (error) {
    toast.error(formatSyncException(operation, error));
  } finally {
    running = null;
    useToolbarRegistry.getState().refreshVisibility();
  }
}

const canUndo = () =>
  isRepositoryOpen() && !!useRepositoryStore.getState().undoInfo?.canUndo;

/** Take back the last Git operation, once confirmed. */
async function undoLast(): Promise<void> {
  const { undoInfo, performUndo } = useRepositoryStore.getState();
  if (!undoInfo?.canUndo) return;

  const confirmed = await confirm({
    title: "Undo",
    description: `Are you sure you want to undo?\n\n${undoInfo.description}`,
    confirmLabel: "Undo",
  });

  if (confirmed) {
    const success = await performUndo();
    if (success) {
      queryClient.invalidateQueries({ queryKey: ["commitHistory"] });
      queryClient.invalidateQueries({ queryKey: ["stagingStatus"] });
      queryClient.invalidateQueries({ queryKey: ["repositoryStatus"] });
    }
  }
}

export async function onActivate(api: ExtensionAPI): Promise<void> {
  // ── Commands ──────────────────────────────────────────────

  api.registerCommand({
    id: "push",
    title: "Push",
    description: "Push commits to remote",
    category: "Sync",
    shortcut: "mod+shift+u",
    icon: ArrowUp,
    action: () => runSync("push"),
    enabled: whenRepoOpen,
  });

  api.registerCommand({
    id: "pull",
    title: "Pull",
    description: "Pull changes from remote",
    category: "Sync",
    shortcut: "mod+shift+l",
    icon: ArrowDown,
    action: () => runSync("pull"),
    enabled: whenRepoOpen,
  });

  api.registerCommand({
    id: "fetch",
    title: "Fetch",
    description: "Fetch updates from remote",
    category: "Sync",
    shortcut: "mod+shift+f",
    icon: CloudDownload,
    action: () => runSync("fetch"),
    enabled: whenRepoOpen,
  });

  api.registerCommand({
    id: "stage-all",
    title: "Stage All",
    description: "Stage all changes for commit",
    category: "Sync",
    shortcut: "mod+shift+a",
    icon: FileCheck,
    action: async () => {
      try {
        const result = await tauriCommands.stageAll();
        if (result.status === "error") {
          toast.error(`Failed to stage: ${getErrorMessage(result.error)}`);
          return;
        }
        toast.success("Staged all changes");
      } catch (error) {
        toast.error(`Failed to stage: ${String(error)}`);
      }
    },
    enabled: whenRepoOpen,
  });

  api.registerCommand({
    id: "toggle-amend",
    title: "Toggle Amend",
    description: "Toggle amend mode for next commit",
    category: "Sync",
    shortcut: "mod+shift+m",
    icon: RotateCcw,
    action: () => {
      document.dispatchEvent(new CustomEvent("toggle-amend"));
    },
    enabled: whenRepoOpen,
  });

  api.registerCommand({
    id: "undo",
    title: "Undo Last Git Operation",
    description: "Take back the last commit, merge, checkout...",
    category: "Repository",
    icon: Undo2,
    action: undoLast,
    enabled: canUndo,
  });

  // ── Toolbar Actions ───────────────────────────────────────

  api.contributeToolbar({
    id: "push",
    label: "Push",
    icon: ArrowUp,
    group: "git-actions",
    priority: 40,
    commandId: "ext:sync:push",
    when: whenRepoOpen,
    isLoading: () => running === "push",
    execute: () => runSync("push"),
  });

  api.contributeToolbar({
    id: "pull",
    label: "Pull",
    icon: ArrowDown,
    group: "git-actions",
    priority: 50,
    commandId: "ext:sync:pull",
    when: whenRepoOpen,
    isLoading: () => running === "pull",
    execute: () => runSync("pull"),
  });

  api.contributeToolbar({
    id: "fetch",
    label: "Fetch",
    icon: CloudDownload,
    group: "git-actions",
    priority: 60,
    commandId: "ext:sync:fetch",
    when: whenRepoOpen,
    isLoading: () => running === "fetch",
    execute: () => runSync("fetch"),
  });

  api.contributeToolbar({
    id: "undo",
    label: "Undo",
    icon: Undo2,
    group: "git-actions",
    priority: 80,
    commandId: "ext:sync:undo",
    when: canUndo,
    isLoading: () => useRepositoryStore.getState().undoIsUndoing,
    execute: undoLast,
  });
}

export function onDeactivate(): void {
  // No custom cleanup needed -- api.cleanup() handles all registrations
}

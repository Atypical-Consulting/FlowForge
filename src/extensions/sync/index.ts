import {
  ArrowDown,
  ArrowUp,
  CloudDownload,
  FileCheck,
  RotateCcw,
  Undo2,
  X,
} from "lucide-react";
import type { ExtensionAPI } from "@/framework/extension-system/ExtensionAPI";
import type { ToolbarActionStatus } from "@/framework/extension-system/toolbarRegistry";
import { confirm } from "@/framework/stores/confirm";
import { toast } from "@/framework/stores/toast";
import { commands as tauriCommands } from "../../bindings";
import { confirmConflicts } from "../../core/lib/confirmConflicts";
import { getErrorMessage } from "../../core/lib/errors";
import { queryClient } from "../../core/lib/queryClient";
import { cancelSync, getRunningSync, runSync } from "../../core/lib/syncRemote";
import {
  isRepositoryOpen,
  useGitOpsStore as useRepositoryStore,
} from "../../core/stores/domain/git-ops";
import { pinRepository } from "../../core/stores/domain/git-ops/trackRepository";

import type { SyncOperation } from "./lib/syncMessages";

const whenRepoOpen = isRepositoryOpen;

const commits = (n: number) => `${n} commit${n === 1 ? "" : "s"}`;

function pullStatus(): ToolbarActionStatus {
  const sync = useRepositoryStore.getState().branchSync;
  if (!sync?.behind) return { label: "Pull", tooltip: "Pull from the remote" };
  return {
    label: `Pull ${sync.behind}`,
    tooltip: `Pull ${commits(sync.behind)} from ${sync.upstream}`,
    highlight: true,
  };
}

function pushStatus(): ToolbarActionStatus {
  const sync = useRepositoryStore.getState().branchSync;
  if (sync && !sync.upstream) {
    return {
      label: "Publish",
      tooltip: "Publish this branch: it is not on the remote yet",
      highlight: true,
    };
  }
  if (!sync?.ahead) return { label: "Push", tooltip: "Push to the remote" };
  return {
    label: `Push ${sync.ahead}`,
    tooltip: `Push ${commits(sync.ahead)} to ${sync.upstream}`,
    highlight: true,
  };
}

/** What a sync button says: how far it is while it runs, else its usual text. */
const statusOf =
  (operation: SyncOperation, idle: () => ToolbarActionStatus) =>
  (): ToolbarActionStatus => {
    const { syncOperation, syncProgress } = useRepositoryStore.getState();
    return syncOperation === operation && syncProgress
      ? { label: syncProgress, highlight: true }
      : idle();
  };

const canUndo = () =>
  isRepositoryOpen() && !!useRepositoryStore.getState().undoInfo?.canUndo;

/** Take back the last Git operation, once confirmed. */
async function undoLast(): Promise<void> {
  // Named after what Git says now: a commit made a moment ago, here or in a
  // terminal, is what would be undone.
  await useRepositoryStore.getState().loadUndoInfo();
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
    action: async () => void (await runSync("push")),
    enabled: whenRepoOpen,
  });

  api.registerCommand({
    id: "pull",
    title: "Pull",
    description: "Pull changes from remote",
    category: "Sync",
    shortcut: "mod+shift+l",
    icon: ArrowDown,
    action: async () => void (await runSync("pull")),
    enabled: whenRepoOpen,
  });

  api.registerCommand({
    id: "fetch",
    title: "Fetch",
    description: "Fetch updates from remote",
    category: "Sync",
    shortcut: "mod+shift+f",
    icon: CloudDownload,
    action: async () => void (await runSync("fetch")),
    enabled: whenRepoOpen,
  });

  api.registerCommand({
    id: "cancel",
    title: "Cancel Push, Pull or Fetch",
    description: "Stop the transfer that is running",
    category: "Sync",
    icon: X,
    action: cancelSync,
    enabled: () => getRunningSync() !== null,
  });

  api.registerCommand({
    id: "stage-all",
    title: "Stage All Files",
    description: "Stage every changed and untracked file",
    category: "Sync",
    shortcut: "mod+shift+a",
    icon: FileCheck,
    action: async () => {
      try {
        const pinned = pinRepository(useRepositoryStore.getState);
        if (!(await confirmConflicts())) return;
        pinned();
        const result = await tauriCommands.stageAll();
        if (result.status === "error") {
          toast.error(`Failed to stage: ${getErrorMessage(result.error)}`);
          return;
        }
        toast.success("Staged all files");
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
    isLoading: () => getRunningSync() === "push",
    status: statusOf("push", pushStatus),
    execute: async () => void (await runSync("push")),
  });

  api.contributeToolbar({
    id: "pull",
    label: "Pull",
    icon: ArrowDown,
    group: "git-actions",
    priority: 50,
    commandId: "ext:sync:pull",
    when: whenRepoOpen,
    isLoading: () => getRunningSync() === "pull",
    status: statusOf("pull", pullStatus),
    execute: async () => void (await runSync("pull")),
  });

  api.contributeToolbar({
    id: "fetch",
    label: "Fetch",
    icon: CloudDownload,
    group: "git-actions",
    priority: 60,
    commandId: "ext:sync:fetch",
    when: whenRepoOpen,
    isLoading: () => getRunningSync() === "fetch",
    status: statusOf("fetch", () => ({
      label: "Fetch",
      tooltip: "Fetch from the remote",
    })),
    execute: async () => void (await runSync("fetch")),
  });

  api.contributeToolbar({
    id: "cancel",
    label: "Cancel",
    icon: X,
    group: "git-actions",
    priority: 70,
    commandId: "ext:sync:cancel",
    when: () => useRepositoryStore.getState().syncIsLong,
    status: () => ({
      label: "Cancel",
      tooltip: `Cancel the ${getRunningSync()}`,
      highlight: true,
    }),
    execute: cancelSync,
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

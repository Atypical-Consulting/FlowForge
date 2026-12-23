import { Channel } from "@tauri-apps/api/core";
import { gitHookBus } from "@/core/services/gitHookBus";
import { toast, useToastStore } from "@/framework/stores/toast";
import { commands, type SyncProgress } from "../../bindings";
import {
  describeProgress,
  describeSyncResult,
  formatSyncException,
  type SyncOperation,
} from "../../extensions/sync/lib/syncMessages";
import {
  closeQuestion,
  showQuestion,
} from "../components/ui/QuestionDialogHost";
import { useGitOpsStore } from "../stores/domain/git-ops";
import { trackRepository } from "../stores/domain/git-ops/trackRepository";
import { usePreferencesStore } from "../stores/domain/preferences";
import { queryClient } from "./queryClient";

/**
 * The remote that push, pull and fetch use: the one Git has for the current
 * branch, else the "Default remote" setting when the repository has it, else
 * `origin`, else the first configured one.
 */
export async function getSyncRemote(
  operation: SyncOperation = "fetch",
): Promise<string> {
  const { settingsData } = usePreferencesStore.getState();
  const preferred = settingsData.git.defaultRemote.trim() || "origin";
  const remotes = await commands.getRemotes();
  if (remotes.status === "error") return preferred;
  const ofBranch = remotes.data.find((r) =>
    operation === "push" ? r.pushesHere : r.pullsHere,
  );
  if (ofBranch) return ofBranch.name;
  const names = remotes.data.map((r) => r.name);
  return (
    [preferred, "origin"].find((name) => names.includes(name)) ??
    names[0] ??
    preferred
  );
}

/** The sync operation in progress. They share refs, so only one runs at a time. */
let running: SyncOperation | null = null;

export const getRunningSync = () => running;

/** The message of the last failure of each operation, which stays on screen. */
const failures = new Map<SyncOperation, string>();

let isCancelled = false;
let longTimer: ReturnType<typeof setTimeout> | undefined;

/** Most are over by then: a Cancel button would only flash. */
const LONG_DELAY = 3000;

/** Mirrored in the store, whose changes make the toolbar look again. */
function setRunning(operation: SyncOperation | null) {
  running = operation;
  isCancelled = false;
  useGitOpsStore.setState({
    syncOperation: operation,
    syncProgress: null,
    syncIsLong: false,
  });
  clearTimeout(longTimer);
  if (operation)
    longTimer = setTimeout(
      () => useGitOpsStore.setState({ syncIsLong: true }),
      LONG_DELAY,
    );
}

/** Stop the running push, pull or fetch, which then says so. */
export async function cancelSync(): Promise<void> {
  if (!running) return;
  isCancelled = true;
  await commands.cancelSync();
}

/** Nothing is said of a transfer that is over before one could read it. */
const PROGRESS_DELAY = 1000;

/** Tells the toolbar how far the running operation is. */
function progressChannel(): Channel<SyncProgress> {
  const start = Date.now();
  const channel = new Channel<SyncProgress>();
  channel.onmessage = (progress) => {
    if (progress.event === "question") {
      if (running) showQuestion({ ...progress.data, cancel: cancelSync });
      return;
    }
    const syncProgress = describeProgress(progress);
    if (running && syncProgress && Date.now() - start > PROGRESS_DELAY)
      useGitOpsStore.setState({ syncProgress });
  };
  return channel;
}

/**
 * Push, pull or fetch, announce the outcome in a toast and tell the panels.
 * Resolves to whether it succeeded; never rejects.
 */
export async function runSync(operation: SyncOperation): Promise<boolean> {
  if (running) {
    toast.info(`Wait for the running ${running} to finish`);
    return false;
  }
  setRunning(operation);
  // What the last attempt said is over
  useToastStore.getState().removeToast(failures.get(operation) ?? "");
  const isSameRepository = trackRepository(useGitOpsStore.getState);
  try {
    const run = {
      push: commands.pushToRemote,
      pull: commands.pullFromRemote,
      fetch: commands.fetchFromRemote,
    }[operation];
    const remote = await getSyncRemote(operation);
    // The backend acts on the repository open now, not on the one asked for.
    if (!isSameRepository()) return false;
    const result = await run(remote, progressChannel());
    const outcome = describeSyncResult(operation, result, remote);
    if (!outcome.ok && isCancelled) {
      toast.info(`Cancelled the ${operation}`);
      return false;
    }
    if (!outcome.ok) {
      failures.set(operation, toast.error(outcome.message));
      return false;
    }
    toast.success(outcome.message);
    for (const key of ["commitHistory", "stagingStatus", "repositoryStatus"]) {
      queryClient.invalidateQueries({ queryKey: [key] });
    }
    gitHookBus.emitDid(operation);
    return true;
  } catch (error) {
    failures.set(
      operation,
      toast.error(
        formatSyncException(operation, error),
        isSameRepository()
          ? { label: "Retry", onClick: () => void runSync(operation) }
          : undefined,
      ),
    );
    return false;
  } finally {
    closeQuestion();
    setRunning(null);
  }
}

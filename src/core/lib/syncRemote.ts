import { Channel } from "@tauri-apps/api/core";
import { gitHookBus } from "@/core/services/gitHookBus";
import { toast } from "@/framework/stores/toast";
import { commands, type SyncProgress } from "../../bindings";
import {
  describeSyncResult,
  formatSyncException,
  type SyncOperation,
} from "../../extensions/sync/lib/syncMessages";
import { useGitOpsStore } from "../stores/domain/git-ops";
import { trackRepository } from "../stores/domain/git-ops/trackRepository";
import { usePreferencesStore } from "../stores/domain/preferences";
import { queryClient } from "./queryClient";

/**
 * The remote that push, pull and fetch use: the "Default remote" setting when
 * the repository has it, else `origin`, else the first configured one.
 *
 * ponytail: ignores the upstream of the current branch, which no backend
 * command exposes; put it first once one does.
 */
export async function getSyncRemote(): Promise<string> {
  const { settingsData } = usePreferencesStore.getState();
  const preferred = settingsData.git.defaultRemote.trim() || "origin";
  const remotes = await commands.getRemotes();
  if (remotes.status === "error") return preferred;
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

/**
 * Push, pull or fetch, announce the outcome in a toast and tell the panels.
 * Resolves to whether it succeeded; never rejects.
 */
export async function runSync(operation: SyncOperation): Promise<boolean> {
  if (running) {
    toast.info(`Wait for the running ${running} to finish`);
    return false;
  }
  running = operation;
  const isSameRepository = trackRepository(useGitOpsStore.getState);
  try {
    const run = {
      push: commands.pushToRemote,
      pull: commands.pullFromRemote,
      fetch: commands.fetchFromRemote,
    }[operation];
    const remote = await getSyncRemote();
    // The backend acts on the repository open now, not on the one asked for.
    if (!isSameRepository()) return false;
    const result = await run(remote, new Channel<SyncProgress>());
    const outcome = describeSyncResult(operation, result, remote);
    if (!outcome.ok) {
      toast.error(outcome.message);
      return false;
    }
    toast.success(outcome.message);
    for (const key of ["commitHistory", "stagingStatus", "repositoryStatus"]) {
      queryClient.invalidateQueries({ queryKey: [key] });
    }
    gitHookBus.emitDid(operation);
    return true;
  } catch (error) {
    toast.error(
      formatSyncException(operation, error),
      isSameRepository()
        ? { label: "Retry", onClick: () => void runSync(operation) }
        : undefined,
    );
    return false;
  } finally {
    running = null;
  }
}

import { Channel } from "@tauri-apps/api/core";
import { useEffect } from "react";
import { toast } from "@/framework/stores/toast";
import { commands, type SyncProgress } from "../../bindings";
import { getErrorMessage } from "../lib/errors";
import { getRunningSync, getSyncRemote } from "../lib/syncRemote";
import { useGitOpsStore } from "../stores/domain/git-ops";
import { usePreferencesStore } from "../stores/domain/preferences";

/** Resolves to why it failed, if it did. */
async function fetchInBackground(): Promise<string | null> {
  const remotes = await commands.getRemotes();
  // Nothing to fetch from is not a failure.
  if (remotes.status === "ok" && remotes.data.length === 0) return null;
  const channel = new Channel<SyncProgress>();
  channel.onmessage = ({ event, data }) => {
    // Nobody asked for this fetch: it fails without a passphrase.
    if (event === "question") void commands.answerQuestion(data.id, null);
  };
  const result = await commands.fetchFromRemote(await getSyncRemote(), channel);
  return result.status === "error" ? getErrorMessage(result.error) : null;
}

/**
 * Fetch the open repository at the interval chosen in the Git settings. The
 * file watcher picks up the refs that moved. A failure is announced once, not
 * at every tick.
 */
export function useAutoFetch() {
  const repoPath = useGitOpsStore((s) => s.repoStatus?.repoPath);
  const minutes = usePreferencesStore(
    (s) => s.settingsData.git.autoFetchInterval,
  );

  useEffect(() => {
    if (!repoPath || !minutes) return;
    let isFetching = false;
    let hasFailed = false;
    const timer = setInterval(async () => {
      if (isFetching || getRunningSync()) return;
      isFetching = true;
      const error = await fetchInBackground().catch(String);
      isFetching = false;
      if (error && !hasFailed) toast.warning(`Auto-fetch failed: ${error}`);
      hasFailed = !!error;
    }, minutes * 60_000);
    return () => clearInterval(timer);
  }, [repoPath, minutes]);
}

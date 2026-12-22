import { Channel } from "@tauri-apps/api/core";
import { useEffect } from "react";
import { toast } from "@/framework/stores/toast";
import { commands, type SyncProgress } from "../../bindings";
import { getErrorMessage } from "../lib/errors";
import { getRunningSync, getSyncRemote } from "../lib/syncRemote";
import { useGitOpsStore } from "../stores/domain/git-ops";
import { usePreferencesStore } from "../stores/domain/preferences";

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
      const error = await getSyncRemote()
        .then((remote) =>
          commands.fetchFromRemote(remote, new Channel<SyncProgress>()),
        )
        .then(
          (r) => (r.status === "error" ? getErrorMessage(r.error) : null),
          String,
        );
      isFetching = false;
      if (error && !hasFailed) toast.warning(`Auto-fetch failed: ${error}`);
      hasFailed = !!error;
    }, minutes * 60_000);
    return () => clearInterval(timer);
  }, [repoPath, minutes]);
}

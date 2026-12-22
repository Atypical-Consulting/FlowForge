import { toast } from "@/framework/stores/toast";
import { useGitOpsStore } from "../../../core/stores/domain/git-ops";
import { usePreferencesStore } from "../../../core/stores/domain/preferences";

/** Check out a branch; for `origin/x`, the local branch `x` that tracks it. */
export async function switchToBranch(
  name: string,
  isRemote: boolean,
): Promise<void> {
  const store = useGitOpsStore.getState();
  const done = isRemote
    ? await store.checkoutRemoteBranch(name)
    : await store.checkoutBranch(name);
  if (!done) {
    const reason = useGitOpsStore.getState().branchError;
    toast.error(`Could not switch to ${name}${reason ? `: ${reason}` : ""}`);
    return;
  }
  const repoPath = store.repoStatus?.repoPath;
  if (repoPath)
    await usePreferencesStore
      .getState()
      .recordBranchVisit(
        repoPath,
        isRemote ? name.replace(/^[^/]+\//, "") : name,
      );
}

import { open } from "@tauri-apps/plugin-dialog";
import { openBlade } from "@/framework/layout/bladeOpener";
import { getBladeRegistration } from "@/framework/layout/bladeRegistry";
import { getNavigationActor } from "@/framework/layout/navigation/context";
import { toast } from "@/framework/stores/toast";
import { commands } from "../../../bindings";
import { recordRecentRepo } from "../../../core/hooks/useRecentRepos";
import { getErrorMessage } from "../../../core/lib/errors";
import { useGitOpsStore } from "../../../core/stores/domain/git-ops";

/** Open the repository at `path`, leaving the blades of the current one. */
export async function switchRepository(path: string): Promise<void> {
  await useGitOpsStore.getState().openRepository(path);
  getNavigationActor().send({ type: "RESET_STACK" });
  await recordRecentRepo(path);
}

/**
 * Pick a folder and switch to it, from an open repository. The folder is
 * checked first: a failed open would close the current repository.
 */
export async function pickAndSwitchRepository(): Promise<void> {
  try {
    const path = await open({
      directory: true,
      multiple: false,
      title: "Open Git Repository",
    });
    if (typeof path !== "string") return;

    const isRepo = await commands.isGitRepository(path);
    if (isRepo.status === "error") {
      toast.error(
        `Could not open repository: ${getErrorMessage(isRepo.error)}`,
      );
    } else if (isRepo.data) {
      await switchRepository(path);
    } else if (getBladeRegistration("init-repo")) {
      openBlade("init-repo", { directoryPath: path });
    } else {
      toast.error("This folder is not a Git repository");
    }
  } catch (e) {
    toast.error(
      `Could not open repository: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

import { open } from "@tauri-apps/plugin-dialog";
import { useSelector } from "@xstate/react";
import { useCallback, useEffect, useState } from "react";
import { openBlade } from "@/framework/layout/bladeOpener";
import {
  getBladeRegistration,
  useBladeRegistry,
} from "@/framework/layout/bladeRegistry";
import { useNavigationActorRef } from "@/framework/layout/navigation/context";
import { selectBladeStack } from "@/framework/layout/navigation/selectors";
import { toast } from "@/framework/stores/toast";
import { commands } from "../../bindings";
import { BranchSwitcher } from "../../extensions/branches/components/BranchSwitcher";
import { CloneForm } from "../../extensions/repository/components/CloneForm";
import { RepoSwitcher } from "../../extensions/repository/components/RepoSwitcher";
import { WorkflowNavigation } from "../blades/_shared";
import { useRecentRepos } from "../hooks/useRecentRepos";
import {
  useGitOpsStore as useBranchStore,
  useGitOpsStore as useRepositoryStore,
  useGitOpsStore as useStashStore,
} from "../stores/domain/git-ops";
import { usePreferencesStore as useNavigationStore } from "../stores/domain/preferences";
import { MenuBar } from "./menu-bar";
import { Toolbar } from "./toolbar/Toolbar";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

interface StashConfirmTarget {
  branchName: string;
  isRemote: boolean;
}

export function Header() {
  const {
    repoStatus: status,
    openRepository,
    refreshRepoStatus: refreshStatus,
  } = useRepositoryStore();
  const { checkoutBranch, checkoutRemoteBranch } = useBranchStore();
  const { saveStash } = useStashStore();
  const { addRecentRepo } = useRecentRepos();
  const navigationStore = useNavigationStore();
  const [stashConfirmTarget, setStashConfirmTarget] =
    useState<StashConfirmTarget | null>(null);

  // Repo switching: open new repo atomically, show toast
  const handleRepoSwitch = useCallback(
    async (path: string) => {
      try {
        if (!(await openRepository(path))) return;
        await addRecentRepo(path);

        const { repoStatus } = useRepositoryStore.getState();
        toast.success(`Switched to ${repoStatus?.repoName ?? path}`);
      } catch (e) {
        toast.error(
          `Failed to switch repository: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    },
    [openRepository, addRecentRepo],
  );

  // The welcome page answers "Open" and "Clone" itself while it is on screen;
  // everywhere else nothing would.
  const repoPath = status?.repoPath;
  const hasWelcomePage = useBladeRegistry((s) => s.items.has("welcome-screen"));
  const isRootBlade = useSelector(
    useNavigationActorRef(),
    (state) => selectBladeStack(state).length === 1,
  );
  const isWelcomeVisible = !repoPath && hasWelcomePage && isRootBlade;
  const [showClone, setShowClone] = useState(false);

  useEffect(() => {
    if (isWelcomeVisible) return;
    const onOpen = async () => {
      const path = await open({
        directory: true,
        multiple: false,
        title: "Open Git Repository",
      });
      if (typeof path !== "string") return;
      const isRepo = await commands.isGitRepository(path);
      if (isRepo.status === "ok" && !isRepo.data) {
        if (getBladeRegistration("init-repo")) {
          openBlade("init-repo", { directoryPath: path });
        } else {
          toast.error(`${path} is not a Git repository`);
        }
        return;
      }
      await handleRepoSwitch(path);
    };
    const onClone = () => setShowClone(true);
    document.addEventListener("open-repository-dialog", onOpen);
    document.addEventListener("clone-repository-dialog", onClone);
    return () => {
      document.removeEventListener("open-repository-dialog", onOpen);
      document.removeEventListener("clone-repository-dialog", onClone);
    };
  }, [isWelcomeVisible, handleRepoSwitch]);

  // The clone form opens what it cloned.
  useEffect(() => {
    if (repoPath) setShowClone(false);
  }, [repoPath]);

  // Perform the actual branch switch (local or remote)
  const performBranchSwitch = useCallback(
    async (branchName: string, isRemote: boolean): Promise<boolean> => {
      try {
        const success = isRemote
          ? await checkoutRemoteBranch(branchName)
          : await checkoutBranch(branchName);

        if (success) {
          const localName = isRemote
            ? branchName.replace(/^[^/]+\//, "")
            : branchName;
          if (status) {
            await navigationStore.addNavRecentBranch(
              status.repoPath,
              localName,
            );
          }
          await refreshStatus();
          toast.info(`Switched to ${localName}`);
          return true;
        } else {
          // The store returns false and records the reason (e.g. local
          // changes that the checkout would overwrite); surface it.
          const message = useBranchStore.getState().branchError;
          toast.error(
            message
              ? `Could not switch to ${branchName}: ${message}`
              : `Could not switch to ${branchName}`,
          );
        }
      } catch (e) {
        toast.error(
          `Failed to switch branch: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      return false;
    },
    [
      checkoutBranch,
      checkoutRemoteBranch,
      status,
      navigationStore,
      refreshStatus,
    ],
  );

  // Branch switching: check dirty state first
  const handleBranchSwitch = useCallback(
    async (branchName: string, isRemote: boolean) => {
      if (status?.isDirty) {
        setStashConfirmTarget({ branchName, isRemote });
        return;
      }
      await performBranchSwitch(branchName, isRemote);
    },
    [status, performBranchSwitch],
  );

  // Stash-and-switch handler
  const handleStashAndSwitch = useCallback(async () => {
    if (!stashConfirmTarget) return;
    const { branchName, isRemote } = stashConfirmTarget;
    setStashConfirmTarget(null);

    const stashed = await saveStash(
      `Auto-stash before switching to ${branchName}`,
      true,
    );
    if (!stashed) {
      const reason = useBranchStore.getState().stashError;
      toast.error(
        reason
          ? `Could not stash your changes: ${reason}`
          : "Could not stash your changes",
      );
      return;
    }
    if (!(await performBranchSwitch(branchName, isRemote))) {
      toast.warning("Your changes are kept in the latest stash");
    }
  }, [stashConfirmTarget, saveStash, performBranchSwitch]);

  return (
    <>
      <header className="flex items-center gap-2 h-14 px-4 border-b border-ctp-surface0 bg-ctp-mantle/80 backdrop-blur-md select-none sticky top-0 z-50">
        {/* One row whatever the names: only the two switchers give way. */}
        <div className="flex items-center gap-2 min-w-0">
          <h1 className="shrink-0 text-lg font-semibold text-ctp-text max-lg:sr-only">
            FlowForge
          </h1>
          <div className="shrink-0 w-px h-6 bg-ctp-surface1 max-lg:hidden" />
          <MenuBar />
          {status && (
            <>
              <div className="shrink-0 w-px h-6 bg-ctp-surface1" />
              {/* Each name takes the width it needs while there is some. */}
              <div className="grid min-w-0 grid-cols-[minmax(2.25rem,max-content)_minmax(2.25rem,max-content)] gap-2">
                <RepoSwitcher onSelectRepo={handleRepoSwitch} />
                <BranchSwitcher onSelectBranch={handleBranchSwitch} />
              </div>
            </>
          )}
          {status && <WorkflowNavigation className="shrink-0" />}
        </div>

        <Toolbar />
      </header>

      <Dialog open={showClone} onOpenChange={setShowClone}>
        <DialogContent>
          <DialogTitle className="sr-only">Clone Repository</DialogTitle>
          <CloneForm onCancel={() => setShowClone(false)} />
        </DialogContent>
      </Dialog>

      {/* Stash-and-switch confirmation dialog */}
      <Dialog
        open={stashConfirmTarget !== null}
        onOpenChange={(next) => {
          if (!next) setStashConfirmTarget(null);
        }}
      >
        <DialogContent className="bg-ctp-base">
          <DialogHeader>
            <DialogTitle className="text-ctp-text">
              Uncommitted Changes
            </DialogTitle>
          </DialogHeader>
          <DialogDescription className="text-ctp-subtext0">
            You have uncommitted changes. Would you like to stash them before
            switching to{" "}
            <span className="font-mono font-medium text-ctp-text">
              {stashConfirmTarget?.branchName}
            </span>
            ?
          </DialogDescription>
          <DialogFooter className="mt-4">
            <Button variant="ghost" onClick={() => setStashConfirmTarget(null)}>
              Cancel
            </Button>
            <Button onClick={handleStashAndSwitch} data-autofocus>
              Stash and Switch
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

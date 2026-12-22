import { useEffect } from "react";
import { SidebarListStatus } from "@/core/components/sidebar/SidebarListStatus";
import { gitHookBus } from "@/core/services/gitHookBus";
import { useGitOpsStore as useWorktreeStore } from "../../../core/stores/domain/git-ops";
import { WorktreeItem } from "./WorktreeItem";

interface WorktreePanelProps {
  onOpenDeleteDialog: (worktreeName: string) => void;
}

export function WorktreePanel({ onOpenDeleteDialog }: WorktreePanelProps) {
  const {
    worktreeList: worktrees,
    worktreeIsLoading: isLoading,
    worktreesLoaded: isLoaded,
    worktreeError: error,
    worktreeSelected: selectedWorktree,
    loadWorktrees,
    selectWorktree,
    openInExplorer,
    switchToWorktree,
    clearWorktreeError: clearError,
  } = useWorktreeStore();

  // Load worktrees on mount
  useEffect(() => {
    loadWorktrees();
  }, [loadWorktrees]);

  // The main worktree row shows the checked-out branch, so reload whenever
  // an in-app operation moves HEAD. Gitflow start/finish and external
  // checkouts go through refreshRepositoryState(), which reloads too.
  useEffect(() => {
    const refresh = () => {
      loadWorktrees();
    };
    const unsubCheckout = gitHookBus.onDid(
      "checkout",
      refresh,
      "worktree-panel",
    );
    const unsubCreate = gitHookBus.onDid(
      "branch-create",
      refresh,
      "worktree-panel",
    );
    return () => {
      unsubCheckout();
      unsubCreate();
    };
  }, [loadWorktrees]);

  return (
    <div className="divide-y divide-ctp-surface0">
      <SidebarListStatus
        name="worktrees"
        error={error}
        isLoading={isLoading}
        isLoaded={isLoaded}
        onRetry={loadWorktrees}
        onDismiss={clearError}
      />
      {worktrees.map((worktree) => (
        <WorktreeItem
          key={worktree.name}
          worktree={worktree}
          isSelected={selectedWorktree === worktree.name}
          onSelect={() => selectWorktree(worktree.name)}
          onOpenInExplorer={() => openInExplorer(worktree.path)}
          onSwitchTo={() => switchToWorktree(worktree.path)}
          onDelete={() => onOpenDeleteDialog(worktree.name)}
        />
      ))}
    </div>
  );
}

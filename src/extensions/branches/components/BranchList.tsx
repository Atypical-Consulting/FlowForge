import { Pin, Shield } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { SidebarListStatus } from "@/core/components/sidebar/SidebarListStatus";
import { gitHookBus } from "@/core/services/gitHookBus";
import { confirm } from "@/framework/stores/confirm";
import { toast } from "@/framework/stores/toast";
import { chunksOf, LazyRows } from "../../../core/blades/_shared/LazyRows";
import { useBranchScopes } from "../../../core/hooks/useBranchScopes";
import { useBulkSelect } from "../../../core/hooks/useBulkSelect";
import { useMergeWorkflow } from "../../../core/hooks/useMergeWorkflow";
import type { EnrichedBranch } from "../../../core/lib/branchClassifier";
import {
  bulkDeleteBranches,
  getProtectedBranches,
} from "../../../core/lib/bulkBranchOps";
import {
  selectCurrentBranchName,
  useGitOpsStore as useBranchStore,
  useGitOpsStore as useGitflowStore,
} from "../../../core/stores/domain/git-ops";
import { usePreferencesStore as useBranchMetadataStore } from "../../../core/stores/domain/preferences";
import { BranchBulkActions } from "./BranchBulkActions";
import { BranchItem } from "./BranchItem";
import { BranchScopeSelector } from "./BranchScopeSelector";
import { BulkDeleteDialog } from "./BulkDeleteDialog";
import { CollapsibleSection } from "./CollapsibleSection";
import { CreateBranchDialog } from "./CreateBranchDialog";
import { MergeDialog } from "./MergeDialog";

/** A row and the gap before the next one. */
const ROW_HEIGHT = 32;

interface BranchListProps {
  showCreateDialog: boolean;
  onCloseCreateDialog: () => void;
}

export function BranchList({
  showCreateDialog,
  onCloseCreateDialog,
}: BranchListProps) {
  const {
    branches,
    pinnedBranches,
    activeScopeId,
    setScope,
    scopes,
    repoPath,
    error,
  } = useBranchScopes();

  const {
    checkoutBranch,
    checkoutRemoteBranch,
    deleteBranch,
    reloadBranchLists,
    branchesLoaded: isLoaded,
    clearBranchError: clearError,
  } = useBranchStore();
  const {
    mergeResult: lastMergeResult,
    sourceBranch: mergeSourceBranch,
    state: mergeState,
    startMerge,
  } = useMergeWorkflow();
  const [mergingBranch, setMergingBranch] = useState<string | null>(null);
  // The merge actor is a singleton that keeps its last result. Unless that
  // merge is still conflicted, a result that was already there when the dialog
  // opened belongs to an earlier merge and must not replace the confirmation.
  const [resultAtOpen, setResultAtOpen] = useState(lastMergeResult);
  const currentMergeResult =
    mergeSourceBranch === mergingBranch &&
    (mergeState === "conflicted" || lastMergeResult !== resultAtOpen)
      ? lastMergeResult
      : null;

  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  // Protected branches
  const gitflowStatus = useGitflowStore((s) => s.gitflowStatus);
  const protectedBranches = useMemo(
    () => getProtectedBranches(gitflowStatus),
    [gitflowStatus],
  );

  // Bulk delete state. The backend only deletes local branches, never HEAD.
  const deletableBranches = branches.filter(
    (b) => !b.isRemote && !b.isHead && !protectedBranches.has(b.name),
  );
  const deletableNames = new Set(deletableBranches.map((b) => b.name));
  const bulkSelect = useBulkSelect([...deletableNames]);

  useEffect(() => {
    reloadBranchLists();
    useBranchMetadataStore.getState().initMetadata();
  }, [reloadBranchLists]);

  // Escape leaves "Clean up" (bulk-select) mode. Registered in the bubble
  // phase: the shared Dialog handles Escape in the capture phase and stops
  // propagation, so this never fires while a dialog is open.
  const { selectionMode, exitSelectionMode } = bulkSelect;
  useEffect(() => {
    if (!selectionMode) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      exitSelectionMode();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [selectionMode, exitSelectionMode]);

  // Refresh branch lists after push/fetch/pull operations. Local mutations
  // (create / checkout / delete) already reload both lists inside the store.
  useEffect(() => {
    const unsubPush = gitHookBus.onDid(
      "push",
      reloadBranchLists,
      "branch-list",
    );
    const unsubFetch = gitHookBus.onDid(
      "fetch",
      reloadBranchLists,
      "branch-list",
    );
    const unsubPull = gitHookBus.onDid(
      "pull",
      reloadBranchLists,
      "branch-list",
    );
    return () => {
      unsubPush();
      unsubFetch();
      unsubPull();
    };
  }, [reloadBranchLists]);

  const handleCheckout = async ({ name, isRemote }: EnrichedBranch) => {
    const success = isRemote
      ? await checkoutRemoteBranch(name)
      : await checkoutBranch(name);
    if (success) {
      if (repoPath) {
        // Switching to `origin/x` checks out the local branch `x`, but the
        // name of a remote may contain slashes too: ask where HEAD is now.
        const branchName = selectCurrentBranchName(useBranchStore.getState());
        await useBranchMetadataStore
          .getState()
          .recordBranchVisit(repoPath, branchName);
      }
      return;
    }
    // The store only records the error; make the refused switch visible
    // (e.g. local changes that would be overwritten by the checkout).
    const message = useBranchStore.getState().branchMutationError;
    toast.error(
      message
        ? `Could not switch to ${name}: ${message}`
        : `Could not switch to ${name}`,
    );
  };

  const handleTogglePin = async (branchName: string) => {
    if (!repoPath) return;
    const store = useBranchMetadataStore.getState();
    if (store.isBranchPinned(repoPath, branchName)) {
      await store.unpinBranch(repoPath, branchName);
    } else {
      // The pins are limited, and nobody can unpin a branch that is gone.
      const names = new Set(
        useBranchStore.getState().branchAllList.map((b) => b.name),
      );
      for (const pinned of store.metaPinnedBranches[repoPath] ?? []) {
        if (!names.has(pinned)) await store.unpinBranch(repoPath, pinned);
      }
      await store.pinBranch(repoPath, branchName);
    }
  };

  const handleDelete = async (name: string) => {
    // The list may date from before the merge that was just made.
    const find = () =>
      useBranchStore
        .getState()
        .branchAllList.find((b) => b.name === name && !b.isRemote);
    if (!find()?.isMerged) await reloadBranchLists();
    const isMerged = find()?.isMerged;
    if (!isMerged) {
      const confirmed = await confirm({
        title: "Force delete branch",
        description:
          isMerged === false
            ? `Branch "${name}" has unmerged commits. Force delete?`
            : `Could not tell whether branch "${name}" is merged. Commits that exist only on it will be lost. Force delete?`,
        confirmLabel: "Force delete",
        danger: true,
      });
      if (!confirmed) return;
    }
    if (await deleteBranch(name, !isMerged)) return;
    const message = useBranchStore.getState().branchMutationError;
    if (message) toast.error(`Could not delete ${name}: ${message}`);
  };

  const handleMerge = (branchName: string) => {
    setResultAtOpen(lastMergeResult);
    setMergingBranch(branchName);
  };

  const confirmMerge = () => {
    if (!mergingBranch) return;
    // The machine verifies the repository before merging and toasts when a
    // merge is still in progress; the only way it refuses the request outright
    // is while it is busy, which must never look like a dropped click.
    if (!startMerge(mergingBranch)) {
      toast.error(
        mergeState === "aborting"
          ? "Wait for the current merge to be aborted before starting another one"
          : "A merge is already running — wait for it to finish",
      );
    }
  };

  const closeMergeDialog = () => {
    setMergingBranch(null);
    clearError();
  };

  const handleBulkDelete = async () => {
    setIsDeleting(true);
    try {
      const result = await bulkDeleteBranches({
        branchNames: [...bulkSelect.selected],
        force: false,
      });
      if (result.totalDeleted > 0) {
        toast.success(
          `Deleted ${result.totalDeleted} branch${result.totalDeleted !== 1 ? "es" : ""}`,
        );
      }
      if (result.totalFailed > 0) {
        toast.warning(
          `Kept ${result.totalFailed} branch${result.totalFailed !== 1 ? "es" : ""}: ${result.failed.map((f) => f.error).join("; ")}`,
        );
      }
      // bulkDeleteBranches bypasses the store, so refresh both lists here.
      await reloadBranchLists();
    } catch (e) {
      toast.error(
        `Bulk delete failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    } finally {
      setIsDeleting(false);
      setShowDeleteDialog(false);
      bulkSelect.exitSelectionMode();
    }
  };

  return (
    <div className="flex flex-col h-full">
      <SidebarListStatus
        name="branches"
        error={error}
        // Unknown and not failed: on its way
        isLoading
        isLoaded={isLoaded}
        onRetry={reloadBranchLists}
        onDismiss={clearError}
      />

      <BranchScopeSelector
        scopes={scopes}
        activeScopeId={activeScopeId}
        onChange={setScope}
      />

      {/* Remote branches cannot be deleted from here. */}
      {activeScopeId !== "remote" && (
        <BranchBulkActions
          selectionMode={bulkSelect.selectionMode}
          selectedCount={bulkSelect.selectedCount}
          onEnterSelectionMode={bulkSelect.enterSelectionMode}
          onExitSelectionMode={bulkSelect.exitSelectionMode}
          onSelectAllMerged={() => {
            bulkSelect.selectAllMerged(
              deletableBranches.filter((b) => b.isMerged).map((b) => b.name),
            );
          }}
          onDeleteSelected={() => setShowDeleteDialog(true)}
        />
      )}

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {pinnedBranches.length > 0 && (
          <CollapsibleSection
            title="Quick Access"
            icon={<Pin className="w-3 h-3" />}
            count={pinnedBranches.length}
          >
            <div className="space-y-0.5">
              {pinnedBranches.map((branch) => (
                <BranchItem
                  key={`pin-${branch.name}`}
                  branch={branch}
                  onCheckout={() => handleCheckout(branch)}
                  onDelete={() => handleDelete(branch.name)}
                  onMerge={() => handleMerge(branch.name)}
                  onTogglePin={() => handleTogglePin(branch.name)}
                />
              ))}
            </div>
          </CollapsibleSection>
        )}

        {chunksOf(branches).map((chunk, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a chunk is a position in the list
          <LazyRows key={i} height={chunk.length * ROW_HEIGHT}>
            {() =>
              chunk.map((branch) => (
                <div key={branch.name} className="flex items-center gap-1">
                  {bulkSelect.selectionMode &&
                    protectedBranches.has(branch.name) && (
                      <span title="Protected branch" className="shrink-0 ml-1">
                        <Shield className="w-3.5 h-3.5 text-ctp-blue" />
                      </span>
                    )}
                  {bulkSelect.selectionMode &&
                    deletableNames.has(branch.name) && (
                      <input
                        type="checkbox"
                        checked={bulkSelect.isSelected(branch.name)}
                        onChange={(e) => {
                          const shiftKey =
                            e.nativeEvent instanceof MouseEvent
                              ? (e.nativeEvent as MouseEvent).shiftKey
                              : false;
                          bulkSelect.toggleSelect(branch.name, shiftKey);
                        }}
                        className="accent-ctp-blue shrink-0 ml-1"
                        aria-label={`Select ${branch.name}`}
                      />
                    )}
                  <div className="flex-1 min-w-0">
                    <BranchItem
                      branch={branch}
                      onCheckout={() => handleCheckout(branch)}
                      onDelete={() => handleDelete(branch.name)}
                      onMerge={() => handleMerge(branch.name)}
                      onTogglePin={() => handleTogglePin(branch.name)}
                    />
                  </div>
                </div>
              ))
            }
          </LazyRows>
        ))}
      </div>

      {/* Portalled: a closed sidebar section hides everything inside it. */}
      {showCreateDialog &&
        createPortal(
          <CreateBranchDialog onClose={onCloseCreateDialog} />,
          document.body,
        )}

      {mergingBranch && (
        <MergeDialog
          sourceBranch={mergingBranch}
          result={currentMergeResult}
          onConfirm={confirmMerge}
          onClose={closeMergeDialog}
        />
      )}

      {showDeleteDialog && (
        <BulkDeleteDialog
          branches={deletableBranches.filter((b) =>
            bulkSelect.isSelected(b.name),
          )}
          protectedBranches={Array.from(protectedBranches)}
          isDeleting={isDeleting}
          onConfirm={handleBulkDelete}
          onCancel={() => setShowDeleteDialog(false)}
        />
      )}
    </div>
  );
}

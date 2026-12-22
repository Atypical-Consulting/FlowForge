import { Check, GitBranch, GitMerge, Loader2, Pin, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useContextMenuRegistry } from "@/framework/extension-system/contextMenuRegistry";
import { cn } from "@/framework/lib/utils";
import type { AheadBehind } from "../../../bindings";
import { commands } from "../../../bindings";
import type {
  EnrichedBranch,
  GitflowBranchType,
} from "../../../core/lib/branchClassifier";
import {
  selectCurrentBranchName,
  useGitOpsStore,
} from "../../../core/stores/domain/git-ops";
import { BranchName } from "./BranchName";

const TYPE_ICON_COLORS: Record<GitflowBranchType, string> = {
  main: "text-ctp-blue",
  develop: "text-ctp-green",
  feature: "text-ctp-mauve",
  release: "text-ctp-peach",
  hotfix: "text-ctp-red",
  other: "text-ctp-overlay1",
};

function AheadBehindBadge({ branch }: { branch: EnrichedBranch }) {
  const [counts, setCounts] = useState<AheadBehind | null>(null);

  // `branch` is a new object after every reload of the branch lists (commit,
  // push, fetch, pull, outside ref change), which is when counts can change.
  useEffect(() => {
    if (branch.isRemote) return;
    let cancelled = false;
    commands.getBranchAheadBehind(branch.name).then((result) => {
      if (!cancelled && result.status === "ok") {
        setCounts(result.data);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [branch]);

  if (!counts || (counts.ahead === 0 && counts.behind === 0)) return null;

  return (
    <span className="flex items-center gap-1 text-xs font-mono shrink-0">
      {counts.ahead > 0 && (
        <span
          className="text-ctp-green"
          title={`${counts.ahead} commit(s) ahead of upstream`}
        >
          ↑{counts.ahead}
        </span>
      )}
      {counts.behind > 0 && (
        <span
          className="text-ctp-blue"
          title={`${counts.behind} commit(s) behind upstream`}
        >
          ↓{counts.behind}
        </span>
      )}
    </span>
  );
}

function TypeIcon({ type }: { type: GitflowBranchType }) {
  const icon = (
    <GitBranch className={cn("w-3.5 h-3.5", TYPE_ICON_COLORS[type])} />
  );
  if (type === "other") return <span className="shrink-0">{icon}</span>;
  const label = `${type} branch`;
  return (
    <span role="img" aria-label={label} title={label} className="shrink-0">
      {icon}
    </span>
  );
}

interface BranchItemProps {
  branch: EnrichedBranch;
  onCheckout: () => Promise<unknown> | void;
  onDelete: () => Promise<unknown> | void;
  onMerge: () => Promise<unknown> | void;
  onTogglePin?: () => void;
  disabled?: boolean;
}

export function BranchItem({
  branch,
  onCheckout,
  onDelete,
  onMerge,
  onTogglePin,
  disabled,
}: BranchItemProps) {
  const [loadingAction, setLoadingAction] = useState<
    "checkout" | "merge" | "delete" | null
  >(null);
  const isAnyLoading = loadingAction !== null;
  const currentBranch = useGitOpsStore(selectCurrentBranchName);
  // "Merged" means "can go": never true of a permanent branch, nor of the
  // current one or its remote copy.
  const isDisposable =
    branch.branchType !== "main" &&
    branch.branchType !== "develop" &&
    !branch.isHead &&
    !(
      branch.isRemote && branch.name === `${branch.remoteName}/${currentBranch}`
    );

  const handleAction = async (
    action: "checkout" | "merge" | "delete",
    fn: () => Promise<unknown> | void,
  ) => {
    setLoadingAction(action);
    try {
      await fn();
    } finally {
      setLoadingAction(null);
    }
  };

  return (
    <div
      className={cn(
        // The row itself is not clickable (actions are the hover buttons and
        // the context menu), so use the default arrow rather than the I-beam.
        "@container group/item flex items-center justify-between px-2 py-1 rounded-md cursor-default",
        branch.isHead
          ? "bg-ctp-blue/20 border border-ctp-blue/50"
          : "hover:bg-ctp-surface0",
        disabled && "opacity-50",
      )}
      onContextMenu={(e) => {
        e.preventDefault();
        useContextMenuRegistry
          .getState()
          .showMenu({ x: e.clientX, y: e.clientY }, "branch-list", {
            location: "branch-list",
            branchName: branch.name,
            isHead: branch.isHead,
            isPinned: branch.isPinned,
            // Same callbacks the hover buttons use, so menu items go through
            // the identical confirmation / merge-dialog paths.
            actions: {
              checkout: () => handleAction("checkout", onCheckout),
              merge: () => handleAction("merge", onMerge),
              // Only local branches can be deleted.
              delete: branch.isRemote
                ? undefined
                : () => handleAction("delete", onDelete),
              togglePin: onTogglePin,
            },
          });
      }}
    >
      <div className="flex items-center gap-1.5 min-w-0 flex-1">
        {onTogglePin && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTogglePin();
            }}
            className={cn(
              "p-0.5 rounded shrink-0 transition-opacity",
              branch.isPinned
                ? "text-ctp-blue hover:text-ctp-sapphire opacity-100"
                : "text-ctp-overlay0 hover:text-ctp-subtext0 opacity-0 group-hover/item:opacity-100 focus-visible:opacity-100",
            )}
            title={branch.isPinned ? "Unpin branch" : "Pin branch"}
            aria-label={branch.isPinned ? "Unpin branch" : "Pin branch"}
          >
            <Pin className={cn("w-3 h-3", branch.isPinned && "fill-current")} />
          </button>
        )}
        <TypeIcon type={branch.branchType} />
        <BranchName name={branch.name} className="text-sm font-medium" />
        {branch.isHead && (
          <Check className="w-3.5 h-3.5 shrink-0 text-ctp-green" />
        )}
        {branch.isMerged && isDisposable && (
          <span
            className="@max-[12rem]:hidden shrink-0 text-[10px] leading-none text-ctp-subtext0 px-1 py-0.5 bg-ctp-surface0 rounded"
            title="Merged into the current branch"
            data-testid="branch-merged-badge"
          >
            merged
          </span>
        )}
        <AheadBehindBadge branch={branch} />
      </div>
      {/* Hover actions collapse to zero width when idle so they do not steal
          room from the branch name; they expand on hover or keyboard focus. */}
      <div
        className={cn(
          "flex items-center gap-0.5 shrink-0 overflow-hidden transition-opacity",
          "max-w-0 opacity-0",
          "group-hover/item:max-w-none group-hover/item:opacity-100",
          "group-focus-within/item:max-w-none group-focus-within/item:opacity-100",
        )}
        data-testid="branch-actions"
      >
        {!branch.isHead && (
          <>
            <button
              type="button"
              onClick={() => handleAction("checkout", onCheckout)}
              disabled={disabled || isAnyLoading}
              className="p-1 hover:bg-ctp-surface1 rounded text-ctp-overlay1 hover:text-ctp-text"
              title="Switch to branch"
            >
              {loadingAction === "checkout" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => handleAction("merge", onMerge)}
              disabled={disabled || isAnyLoading}
              className="p-1 hover:bg-ctp-surface1 rounded text-ctp-overlay1 hover:text-ctp-text"
              title="Merge into current branch"
            >
              {loadingAction === "merge" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <GitMerge className="w-3.5 h-3.5" />
              )}
            </button>
            {!branch.isRemote && (
              <button
                type="button"
                onClick={() => handleAction("delete", onDelete)}
                disabled={disabled || isAnyLoading}
                className="p-1 hover:bg-ctp-surface1 rounded text-ctp-overlay1 hover:text-ctp-red"
                title="Delete branch"
              >
                {loadingAction === "delete" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

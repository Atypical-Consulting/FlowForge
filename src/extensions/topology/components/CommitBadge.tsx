import { GitCommit } from "lucide-react";
import { memo } from "react";
import { useContextMenuRegistry } from "@/framework/extension-system/contextMenuRegistry";
import { cn } from "@/framework/lib/utils";
import type { GraphNode } from "../../../bindings";
import {
  COMMIT_TYPE_THEME,
  type ConventionalCommitType,
} from "../../conventional-commits/lib/commit-type-theme";
import {
  BRANCH_BADGE_STYLES,
  BRANCH_RING_COLORS,
  parseConventionalType,
} from "../lib/layoutUtils";

interface CommitBadgeProps {
  node: GraphNode;
  isSelected: boolean;
  onClick: () => void;
}

export const CommitBadge = memo(
  ({ node, isSelected, onClick }: CommitBadgeProps) => {
    const badgeStyle =
      BRANCH_BADGE_STYLES[node.branchType] || BRANCH_BADGE_STYLES.other;
    const ringColor =
      BRANCH_RING_COLORS[node.branchType] || BRANCH_RING_COLORS.other;

    const commitType = parseConventionalType(node.message);
    const theme = commitType
      ? COMMIT_TYPE_THEME[commitType as ConventionalCommitType]
      : null;
    const Icon = theme?.icon ?? GitCommit;
    const iconColor = theme ? theme.color : "text-ctp-overlay1";

    return (
      <button
        type="button"
        onClick={onClick}
        onContextMenu={(e) => {
          e.preventDefault();
          useContextMenuRegistry
            .getState()
            .showMenu({ x: e.clientX, y: e.clientY }, "commit-list", {
              location: "commit-list",
              commitOid: node.oid,
            });
        }}
        className={cn(
          "px-2 py-1 rounded-md border cursor-pointer transition-all",
          "w-full h-full flex items-center gap-1.5 text-xs text-left",
          "focus-visible:outline-2 focus-visible:outline-ctp-blue",
          badgeStyle,
          isSelected &&
            `ring-2 ${ringColor} ring-offset-1 ring-offset-ctp-base shadow-lg`,
        )}
      >
        <Icon className={cn("w-3 h-3 shrink-0", iconColor)} />
        <span className="text-ctp-text truncate flex-1 leading-tight">
          {node.message}
        </span>
        <span className="text-[10px] font-mono text-ctp-subtext0 shrink-0">
          {node.shortOid}
        </span>
      </button>
    );
  },
);

CommitBadge.displayName = "CommitBadge";

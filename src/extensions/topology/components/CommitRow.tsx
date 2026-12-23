// biome-ignore-all lint/a11y/useSemanticElements: a <table> can be neither virtualised nor laid out with these columns
// biome-ignore-all lint/a11y/useFocusableInteractive: the grid has the focus and points at the active row
import { memo } from "react";
import { fullDate } from "@/core/lib/commitDate";
import { cn } from "@/framework/lib/utils";
import type { CommitSummary } from "../../../bindings";
import { GravatarAvatar } from "../../git-insights/components/GravatarAvatar";
import type { ColumnWidths } from "../lib/columns";
import { type GraphRow, UNCOMMITTED_LINE } from "../lib/graphLayout";
import type { RefLabel } from "../lib/refLabels";
import { GraphCell } from "./GraphCell";
import { RefLabels } from "./RefLabels";

export const commitRowId = (oid: string) => `commit-${oid}`;

const NEUTRAL = "var(--catppuccin-color-overlay1)";

interface CommitRowProps {
  commit: CommitSummary;
  /** Its date as shown, which changes with time for the latest. */
  date: string;
  /** Place in the table, the uncommitted changes included. */
  index: number;
  /** Absent while the graph is hidden. */
  graphRow?: GraphRow;
  graphColors: readonly number[];
  graphScrollX: number;
  activeLine?: number;
  widths: ColumnWidths;
  labels?: readonly RefLabel[];
  maxLabels: number;
  isHead: boolean;
  isSelected: boolean;
  /** Its details are open in the next blade. */
  isOpen: boolean;
}

export const rowClass = (isSelected: boolean) =>
  cn(
    "grid h-7 cursor-default select-none items-center text-[13px] text-ctp-text",
    "grid-cols-(--history-columns)",
    isSelected
      ? "bg-ctp-blue/20 group-focus-visible/history:outline-2 group-focus-visible/history:-outline-offset-2 group-focus-visible/history:outline-ctp-blue"
      : "hover:bg-ctp-surface0/50",
  );

export const CommitRow = memo(function CommitRow({
  commit,
  date,
  index,
  graphRow,
  graphColors,
  graphScrollX,
  activeLine,
  widths,
  labels,
  maxLabels,
  isHead,
  isSelected,
  isOpen,
}: CommitRowProps) {
  const isMerge = commit.parentOids.length > 1;
  return (
    <div
      role="row"
      id={commitRowId(commit.oid)}
      data-index={index}
      aria-rowindex={index + 2}
      aria-selected={isSelected}
      aria-current={isOpen || undefined}
      className={rowClass(isSelected)}
    >
      {graphRow && widths.graph !== undefined && (
        <div role="gridcell" data-graph className="relative overflow-hidden">
          <GraphCell
            row={graphRow}
            colors={graphColors}
            width={widths.graph}
            scrollX={graphScrollX}
            isMerge={isMerge}
            isHead={isHead}
            activeLine={activeLine}
          />
        </div>
      )}
      <div role="gridcell" className="flex min-w-0 items-center gap-1.5 px-1.5">
        {labels && (
          <RefLabels
            labels={labels}
            color={
              graphRow && graphRow.line !== UNCOMMITTED_LINE
                ? `var(--graph-lane-${graphColors[graphRow.line]})`
                : NEUTRAL
            }
            max={maxLabels}
            isActive={isSelected}
          />
        )}
        <span
          // Or the start of a subject in Arabic or Hebrew is what gets cut
          dir="auto"
          title={commit.messageSubject}
          className={cn(
            "truncate",
            isHead && "font-semibold",
            isMerge && !isHead && "text-ctp-subtext0",
          )}
        >
          {commit.messageSubject || "(no message)"}
        </span>
      </div>
      {widths.author !== undefined && (
        <div
          role="gridcell"
          title={`${commit.authorName} <${commit.authorEmail}>`}
          className="flex min-w-0 items-center gap-1.5 px-2 text-xs text-ctp-subtext1"
        >
          <span aria-hidden="true" className="shrink-0">
            <GravatarAvatar
              email={commit.authorEmail}
              name={commit.authorName}
              size="xs"
            />
          </span>
          <span dir="auto" className="truncate">
            {commit.authorName}
          </span>
        </div>
      )}
      {widths.date !== undefined && (
        <div
          role="gridcell"
          title={fullDate(commit.timestampMs)}
          className="truncate px-2 text-xs tabular-nums text-ctp-subtext0"
        >
          {date}
        </div>
      )}
      {widths.hash !== undefined && (
        <div
          role="gridcell"
          title={commit.oid}
          className="truncate px-2 font-mono text-xs text-ctp-subtext0"
        >
          {commit.shortOid}
        </div>
      )}
    </div>
  );
});

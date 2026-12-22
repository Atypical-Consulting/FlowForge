import type { HistoryColumn } from "../../../core/stores/domain/preferences/settings.slice";

export const ROW_HEIGHT = 28;
export const LANE_WIDTH = 14;
/** From the edge of the graph to the middle of its first lane. */
export const GRAPH_PADDING = 12;

/** Lanes shown at most before the user makes the column wider. */
const AUTO_LANES = 16;
export const MIN_SUBJECT = 260;
const DEFAULT_WIDTH = { author: 150, date: 104, hash: 76 };
export const MIN_WIDTH: Record<HistoryColumn, number> = {
  graph: 2 * GRAPH_PADDING,
  author: 40,
  date: 72,
  hash: 72,
};

export const graphContentWidth = (laneCount: number): number =>
  2 * GRAPH_PADDING + (Math.max(laneCount, 1) - 1) * LANE_WIDTH;

/**
 * Lanes to make room for: enough for 95% of the latest commits. A few old
 * merges far to the right do not push the subjects away. A second lane always
 * has its room: a lone stash or branch would be out of sight.
 */
export function usualLaneCount(rows: readonly { column: number }[]): number {
  // The first page, so that loading more does not move the columns
  const columns = rows.slice(0, 500).map((row) => row.column);
  columns.sort((a, b) => a - b);
  const usual = columns[Math.floor((columns.length - 1) * 0.95)] ?? 0;
  return Math.max(usual, Math.min(columns[columns.length - 1] ?? 0, 1)) + 1;
}

export type ColumnWidths = Partial<Record<HistoryColumn, number>>;

/**
 * Width of each column in a table that is `width` wide; those without one are
 * hidden. The subject takes the rest, and the details give way to it: first the
 * hash, then the author, then the date. The graph never takes more than half.
 */
export function fitColumns(
  width: number,
  laneCount: number | null,
  chosen: ColumnWidths,
): ColumnWidths {
  const fitted: ColumnWidths = {};
  let left = width;
  if (laneCount !== null) {
    const auto = Math.min(
      graphContentWidth(Math.min(laneCount, AUTO_LANES)),
      Math.max(width * 0.28, 6 * LANE_WIDTH),
    );
    // Whole lanes: one cut in half at the edge looks broken.
    const lanes = Math.floor(
      (Math.min(chosen.graph ?? auto, width / 2) - 2 * GRAPH_PADDING) /
        LANE_WIDTH,
    );
    fitted.graph = graphContentWidth(lanes + 1);
    left -= fitted.graph;
  }
  for (const column of ["date", "author", "hash"] as const) {
    const wanted = chosen[column] ?? DEFAULT_WIDTH[column];
    if (left - wanted < MIN_SUBJECT) break;
    fitted[column] = wanted;
    left -= wanted;
  }
  return fitted;
}

/** The same as a `grid-template-columns`. */
export const gridTemplate = (widths: ColumnWidths): string =>
  [widths.graph, "sub", widths.author, widths.date, widths.hash]
    .filter((w) => w !== undefined)
    .map((w) => (w === "sub" ? "minmax(0, 1fr)" : `${w}px`))
    .join(" ");

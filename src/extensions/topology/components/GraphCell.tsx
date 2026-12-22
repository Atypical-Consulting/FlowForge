import { memo } from "react";
import { GRAPH_PADDING, LANE_WIDTH, ROW_HEIGHT } from "../lib/columns";
import { type GraphRow, NO_LINE, UNCOMMITTED_LINE } from "../lib/graphLayout";

const MIDDLE = ROW_HEIGHT / 2;
/** Lanes arrive above and leave below the middle, so they never overlap. */
const SPREAD = 3;
const RADIUS = 8;
const NODE = 4.5;

const x = (column: number) => GRAPH_PADDING + column * LANE_WIDTH;

/** From the upper edge in `lane` to the commit in `column`, or the reverse. */
function elbow(lane: number, column: number, isIncoming: boolean): string {
  const turn = lane > column ? -RADIUS : RADIUS;
  return isIncoming
    ? `M${x(lane)} 0V${MIDDLE - SPREAD - RADIUS}q0 ${RADIUS} ${turn} ${RADIUS}H${x(column)}`
    : `M${x(lane)} ${ROW_HEIGHT}V${MIDDLE + SPREAD + RADIUS}q0 ${-RADIUS} ${turn} ${-RADIUS}H${x(column)}`;
}

/** Where links overlap, each is then seen as far as its own turn. */
const farthestFirst = (columns: readonly number[], from: number): number[] =>
  [...columns].sort((a, b) => Math.abs(b - from) - Math.abs(a - from));

interface GraphCellProps {
  /** Null for the uncommitted changes. */
  row: GraphRow | null;
  /** Colours of the lines (see `GraphLayout`). */
  colors: readonly number[];
  width: number;
  /** How far the graph is scrolled sideways. */
  scrollX: number;
  isMerge?: boolean;
  isHead?: boolean;
  /** Line of development to bring out. */
  activeLine?: number;
}

export const GraphCell = memo(function GraphCell({
  row,
  colors,
  width,
  scrollX,
  isMerge,
  isHead,
  activeLine,
}: GraphCellProps) {
  const paint = (line: number) =>
    line === UNCOMMITTED_LINE
      ? {
          style: { stroke: "var(--catppuccin-color-overlay1)" },
          strokeDasharray: "2 3",
        }
      : {
          style: { stroke: `var(--graph-lane-${colors[line]})` },
          strokeWidth: line === activeLine ? 3 : undefined,
        };
  const isVisible = (from: number, to = from) =>
    x(Math.max(from, to)) >= scrollX - LANE_WIDTH &&
    x(Math.min(from, to)) <= scrollX + width + LANE_WIDTH;

  if (!row)
    return (
      <Frame width={width} scrollX={scrollX}>
        <path
          d={`M${x(0)} ${MIDDLE + NODE}V${ROW_HEIGHT}`}
          {...paint(UNCOMMITTED_LINE)}
        />
        <circle
          cx={x(0)}
          cy={MIDDLE}
          r={NODE}
          className="fill-ctp-base stroke-ctp-overlay1"
          strokeDasharray="2.5 2"
          strokeWidth={1.5}
        />
      </Frame>
    );

  const { column, line, above, below, incoming, outgoing } = row;
  const isStash = line === UNCOMMITTED_LINE;
  const color = isStash
    ? "var(--catppuccin-color-overlay1)"
    : `var(--graph-lane-${colors[line]})`;
  // Its commit is out of sight: say on which side.
  const hiddenOn =
    x(column) > scrollX + width - NODE
      ? "right"
      : x(column) < scrollX + NODE
        ? "left"
        : null;

  return (
    <>
      <Frame width={width} scrollX={scrollX}>
        {above.map((lane, c) =>
          lane !== NO_LINE && !incoming.includes(c) && isVisible(c) ? (
            <path
              // biome-ignore lint/suspicious/noArrayIndexKey: the index is the column
              key={c}
              d={`M${x(c)} 0V${ROW_HEIGHT}`}
              {...paint(lane)}
            />
          ) : null,
        )}
        {farthestFirst(incoming, column).map((c) =>
          isVisible(c, column) ? (
            <path
              key={`in${c}`}
              data-link="in"
              d={c === column ? `M${x(c)} 0V${MIDDLE}` : elbow(c, column, true)}
              {...paint(above[c])}
            />
          ) : null,
        )}
        {farthestFirst(outgoing, column).map((c) =>
          isVisible(c, column) ? (
            <path
              key={`out${c}`}
              data-link="out"
              d={
                c === column
                  ? `M${x(c)} ${MIDDLE}V${ROW_HEIGHT}`
                  : elbow(c, column, false)
              }
              {...paint(below[c])}
            />
          ) : null,
        )}
        {isHead && (
          <circle
            cx={x(column)}
            cy={MIDDLE}
            r={NODE + 3}
            className="fill-ctp-base"
            style={{ stroke: color }}
            strokeWidth={1.5}
          />
        )}
        {/* Hollow for a merge, dashed for a stash, solid for the others */}
        <circle
          data-node={column}
          cx={x(column)}
          cy={MIDDLE}
          r={isMerge ? NODE - 1 : NODE}
          className="fill-ctp-base"
          style={
            isMerge || isStash
              ? { stroke: color }
              : { fill: color, stroke: color }
          }
          strokeWidth={isMerge ? 2 : isStash ? 1.5 : 0}
          strokeDasharray={isStash ? "2.5 2" : undefined}
        />
      </Frame>
      {hiddenOn && (
        <span
          aria-hidden="true"
          className={`absolute inset-y-0 flex items-center bg-ctp-base text-sm font-bold ${hiddenOn === "right" ? "right-0 pl-0.5" : "left-0 pr-0.5"}`}
          style={{ color }}
        >
          {hiddenOn === "right" ? "›" : "‹"}
        </span>
      )}
      {(isHead || isMerge) && (
        <span className="sr-only">
          {[isHead && "Current commit", isMerge && "Merge"]
            .filter(Boolean)
            .join(", ")}
        </span>
      )}
    </>
  );
});

function Frame({
  width,
  scrollX,
  children,
}: {
  width: number;
  scrollX: number;
  children: React.ReactNode;
}) {
  return (
    <svg
      aria-hidden="true"
      width={width}
      height={ROW_HEIGHT}
      viewBox={`${scrollX} 0 ${width} ${ROW_HEIGHT}`}
      fill="none"
      strokeWidth={2}
      className="block"
    >
      {children}
    </svg>
  );
}

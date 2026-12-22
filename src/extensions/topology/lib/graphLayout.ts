/** What the layout needs to know of a commit. */
export interface LayoutCommit {
  oid: string;
  parentOids: readonly string[];
}

/**
 * Everything to draw in one row. The lanes that cross its upper and lower edge
 * are listed by column, as the id of the line in it (`NO_LINE` when free), and
 * the lower edge of a row is the upper edge of the next.
 */
export interface GraphRow {
  column: number;
  /** Line of development the commit is on. */
  line: number;
  above: readonly number[];
  below: readonly number[];
  /** Columns of the lanes that come from above and end in this commit. */
  incoming: readonly number[];
  /** Columns in which the links to its parents leave through the lower edge. */
  outgoing: readonly number[];
}

export interface GraphLayout {
  rows: GraphRow[];
  /** Index in the palette, by line id. */
  colors: number[];
  columnCount: number;
}

export interface LayoutOptions {
  /** Commit whose first-parent line keeps the leftmost column. */
  trunk?: string | null;
  /** Commit the uncommitted changes will come after: linked to the row above. */
  uncommittedOn?: string | null;
  /** Stashes: beside the lines of development, without being on one. */
  stashes?: ReadonlySet<string>;
  /** Colour wanted for the line that a commit starts, e.g. that of `main`. */
  colorOf?: (oid: string) => number | undefined;
}

export const NO_LINE = -1;
/** Line from what is not committed, stashes included, to its commit. */
export const UNCOMMITTED_LINE = 0;
const TRUNK_LINE = 1;

/** Colours of the palette in the theme (see `--graph-lane-*`). */
export const PALETTE_SIZE = 8;
/** Kept for `main` and `develop`, as in the branch list, when others are free. */
export const MAIN_COLOR = 0;
export const DEVELOP_COLOR = 1;
const CYCLE = [2, 3, 4, 5, 6, 7];

interface Lane {
  /** Commit the lane is heading to. */
  target: string;
  line: number;
  /** Whether it comes from a commit whose first parent is the target. */
  isFirstParent: boolean;
}

/**
 * Give every commit a column, and every link to a parent a lane, in display
 * order (children before parents, one commit per row).
 *
 * - The first parent continues straight down in the column of its child, until
 *   the row of that parent. If several children do, the leftmost keeps the
 *   column and the others bend to it there. The stashes on it share a lane
 *   that gives way to them, and it starts a line when there is no other.
 * - The other parents of a merge join a lane already heading to them, or open
 *   one where it crosses the fewest others.
 * - A lane never moves, is free again from the commit it ends in, and never
 *   passes through a commit it has nothing to do with: each has its own column.
 * - A row only depends on those above it, so the next page changes nothing in
 *   the rows already shown. A lane whose parent is not loaded (yet) simply
 *   continues through the last row.
 */
export function layoutGraph(
  commits: readonly LayoutCommit[],
  { trunk, uncommittedOn, stashes, colorOf }: LayoutOptions = {},
): GraphLayout {
  const rows: GraphRow[] = [];
  const colors: number[] = [-1]; // UNCOMMITTED_LINE has a colour of its own
  const lanes: (Lane | null)[] = [];
  const lastColor: number[] = [];
  let nextInCycle = 0;
  let columnCount = 1;

  /** The most distant from its look-alikes, counted in lanes. */
  const pickColor = (column: number, oid: string): number => {
    const distance = (color: number) => {
      let nearest = lastColor[column] === color ? 1 : Number.POSITIVE_INFINITY;
      for (const step of [-1, 1]) {
        let rank = 0;
        for (let c = column + step; c >= 0 && c < lanes.length; c += step) {
          const lane = lanes[c];
          if (!lane) continue;
          rank++;
          if (rank >= nearest) break;
          if (colors[lane.line] === color) nearest = rank;
        }
      }
      return nearest;
    };
    const wanted = colorOf?.(oid);
    if (wanted !== undefined && distance(wanted) > 1) return wanted;
    let best = CYCLE[nextInCycle];
    for (let i = 1; i < CYCLE.length; i++) {
      const color = CYCLE[(nextInCycle + i) % CYCLE.length];
      if (distance(color) > distance(best)) best = color;
    }
    nextInCycle = (CYCLE.indexOf(best) + 1) % CYCLE.length;
    return best;
  };

  const newLine = (column: number, oid: string): number => {
    const color = pickColor(column, oid);
    lastColor[column] = color;
    return colors.push(color) - 1;
  };

  /** The free column with the fewest lanes between it and `near`. */
  const freeColumn = (near: number): number => {
    let best = lanes.length;
    let bestCost = Number.POSITIVE_INFINITY;
    for (let c = 0; c <= lanes.length; c++) {
      if (lanes[c]) continue;
      let crossed = 0;
      for (let b = Math.min(c, near) + 1; b < Math.max(c, near); b++)
        if (lanes[b]) crossed++;
      const cost = crossed * 1000 + Math.abs(c - near);
      if (cost < bestCost) {
        best = c;
        bestCost = cost;
      }
    }
    return best;
  };

  // Reserved for the trunk, even while newer commits of others come first. Its
  // lane shows only once something leads to it.
  const first = uncommittedOn ?? trunk;
  let trunkIsShown = !first || !!uncommittedOn;
  if (first) {
    lanes[0] = {
      target: first,
      line: UNCOMMITTED_LINE,
      isFirstParent: true,
    };
    colors[TRUNK_LINE] = colorOf?.(first) ?? CYCLE[nextInCycle++];
    lastColor[0] = colors[TRUNK_LINE];
    if (!uncommittedOn) lanes[0].line = TRUNK_LINE;
  }

  const crossing = (): number[] => {
    let length = lanes.length;
    while (length > 0 && !lanes[length - 1]) length--;
    const lines: number[] = [];
    for (let c = 0; c < length; c++) {
      const lane = lanes[c];
      const isHidden = c === 0 && !trunkIsShown;
      lines.push(lane && !isHidden ? lane.line : NO_LINE);
    }
    return lines;
  };

  let below: readonly number[] = crossing();
  for (const { oid, parentOids } of commits) {
    const above = below;
    const isTrunk = oid === first;
    const isStash = !!stashes?.has(oid);
    const ending: number[] = [];
    let column = -1;
    for (let c = 0; c < lanes.length; c++) {
      const lane = lanes[c];
      // The stashes of a commit are all on one lane.
      const isShared =
        isStash &&
        lane?.line === UNCOMMITTED_LINE &&
        !lane.isFirstParent &&
        lane.target === parentOids[0];
      if (!lane || (lane.target !== oid && !isShared)) continue;
      ending.push(c);
      if (column < 0 || (lane.isFirstParent && !lanes[column]?.isFirstParent))
        column = c;
    }

    let line: number;
    if (isTrunk) {
      column = 0;
      line = TRUNK_LINE;
    } else if (column >= 0) {
      line = (lanes[column] as Lane).line;
      if (line === UNCOMMITTED_LINE && !isStash) line = newLine(column, oid);
    } else {
      // Beside the lane it will end in, if there is one.
      const goal = lanes.findIndex((l) => l && l.target === parentOids[0]);
      column = freeColumn(Math.max(goal, 0));
      line = isStash ? UNCOMMITTED_LINE : newLine(column, oid);
    }
    for (const c of ending) lanes[c] = null;
    const incoming =
      isTrunk && !trunkIsShown ? ending.filter((c) => c !== 0) : ending;
    if (isTrunk) trunkIsShown = true;

    const outgoing: number[] = [];
    let isNewLane =
      ending.length !== 1 || ending[0] !== column || above[column] !== line;
    parentOids.forEach((parent, i) => {
      if (parentOids.indexOf(parent) < i) return;
      if (i === 0) {
        const isFirstParent = line !== UNCOMMITTED_LINE;
        lanes[column] = { target: parent, line, isFirstParent };
        outgoing.push(column);
        return;
      }
      isNewLane = true;
      let lane = -1;
      lanes.forEach((l, c) => {
        if (l?.target !== parent || l.line === UNCOMMITTED_LINE) return;
        if (lane < 0 || Math.abs(c - column) < Math.abs(lane - column))
          lane = c;
      });
      if (lane < 0) {
        lane = freeColumn(column);
        lanes[lane] = {
          target: parent,
          line: newLine(lane, parent),
          isFirstParent: false,
        };
      } else if (lane === 0 && !trunkIsShown) {
        trunkIsShown = true;
      }
      outgoing.push(lane);
    });
    while (lanes.length > 0 && !lanes[lanes.length - 1]) lanes.pop();

    // Most commits only continue their own lane: share the list then.
    if (isNewLane || parentOids.length === 0) below = crossing();
    rows.push({ column, line, above, below, incoming, outgoing });
    columnCount = Math.max(columnCount, column + 1, below.length);
  }
  return { rows, colors, columnCount };
}

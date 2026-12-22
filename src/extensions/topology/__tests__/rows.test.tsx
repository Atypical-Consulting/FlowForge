import { render } from "@testing-library/react";
import { fullDate, shortDate } from "@/core/lib/commitDate";
import { createCommitGraph } from "@/core/test-utils/mocks/tauri-commands";
import type { GraphRef } from "../../../bindings";
import { GraphCell } from "../components/GraphCell";
import {
  fitColumns,
  GRAPH_PADDING,
  graphContentWidth,
  LANE_WIDTH,
  ROW_HEIGHT,
  usualLaneCount,
} from "../lib/columns";
import { layoutGraph } from "../lib/graphLayout";
import { describeLabel, labelsByCommit } from "../lib/refLabels";

describe("fitColumns", () => {
  it("drops the hash, then the author, then the date for the subject", () => {
    const shown = (width: number) => Object.keys(fitColumns(width, 3, {}));
    expect(shown(1000).sort()).toEqual(["author", "date", "graph", "hash"]);
    expect(shown(620).sort()).toEqual(["author", "date", "graph"]);
    expect(shown(450).sort()).toEqual(["date", "graph"]);
    expect(shown(360)).toEqual(["graph"]);
  });

  it("cuts the graph between lanes, and never lets it take over", () => {
    for (const chosen of [undefined, 30, 137, 5000]) {
      const { graph = 0 } = fitColumns(900, 80, { graph: chosen });
      expect((graph - graphContentWidth(1)) % LANE_WIDTH).toBe(0);
      expect(graph).toBeLessThanOrEqual(450);
    }
    expect(fitColumns(900, null, {}).graph).toBeUndefined();
  });

  it("does not make room for the lanes of a few commits", () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({ column: i % 3 }));
    rows[40] = { column: 60 };
    expect(usualLaneCount(rows)).toBe(3);
    expect(usualLaneCount([])).toBe(1);
    // Only one is beside the others, such as a stash
    const stash = rows.map((_, i) => ({ column: i === 1 ? 1 : 0 }));
    expect(usualLaneCount(stash)).toBe(2);
  });
});

it("writes recent dates as an age, and the others in full", () => {
  const now = Date.UTC(2026, 5, 15, 12);
  const minute = 60_000;
  expect(shortDate(now - 10_000, now)).toBe("just now");
  expect(shortDate(now + 2 * minute, now)).toBe("just now");
  expect(shortDate(now - 59 * minute, now)).toBe("59m ago");
  expect(shortDate(now - 23 * 60 * minute, now)).toBe("23h ago");
  expect(shortDate(now - 6 * 1440 * minute, now)).toBe("6d ago");
  expect(shortDate(now - 8 * 1440 * minute, now)).toContain("2026");
  expect(shortDate(now + 1440 * minute, now)).toContain("2026");
});

it("survives a date that cannot be written", () => {
  // Microseconds taken for seconds
  expect(shortDate(1.7e18)).toBe("Invalid date");
  expect(fullDate(1.7e18)).toBe("Invalid date");
});

describe("labelsByCommit", () => {
  const ref = (
    name: string,
    kind: GraphRef["kind"],
    oid: string,
    remote: string | null = null,
  ): GraphRef => ({ name, kind, oid, remote });
  const refs = [
    ref("v1", "tag", "a"),
    ref("feature/x", "branch", "a"),
    ref("main", "branch", "a"),
    ref("origin/main", "remote", "a", "origin"),
    ref("up/stream/main", "remote", "a", "up/stream"),
    ref("origin/feature/x", "remote", "b", "origin"),
  ];

  it("puts the current branch first, with the remotes that are level with it", () => {
    const labels = labelsByCommit(
      createCommitGraph({ refs, head: "a", headBranch: "main" }),
    );
    expect(labels.get("a")?.map(describeLabel)).toEqual([
      "Branch main, checked out, also on origin, up/stream",
      "Branch feature/x",
      "Tag v1",
    ]);
    expect(labels.get("b")?.map(describeLabel)).toEqual([
      "Remote branch origin/feature/x",
    ]);
  });

  it("shows a detached HEAD", () => {
    const labels = labelsByCommit(createCommitGraph({ refs, head: "b" }));
    expect(labels.get("b")?.[0]).toMatchObject({ kind: "head", name: "HEAD" });
    expect(labels.get("a")?.some((l) => l.isCurrent)).toBe(false);
  });
});

it("draws every link from the edge of its lane to its commit", () => {
  // m merges b and c into a; all three start at r.
  const commits = [
    { oid: "m", parentOids: ["a", "b", "c"] },
    { oid: "a", parentOids: ["r"] },
    { oid: "b", parentOids: ["r"] },
    { oid: "c", parentOids: ["r"] },
    { oid: "r", parentOids: [] },
  ];
  const { rows, colors } = layoutGraph(commits);
  const x = (column: number) => GRAPH_PADDING + column * LANE_WIDTH;
  const links = (index: number, end: string) => {
    const { container } = render(
      <GraphCell row={rows[index]} colors={colors} width={200} scrollX={0} />,
    );
    return [...container.querySelectorAll(`[data-link="${end}"]`)].map(
      (p) => p.getAttribute("d") ?? "",
    );
  };

  const toNode = (d: string) => d.endsWith(`H${x(0)}`) || /^M12 \d+V/.test(d);
  const out = links(0, "out");
  expect(out).toHaveLength(3);
  expect(out.every(toNode)).toBe(true);
  expect(out.filter((d) => d.includes(` ${ROW_HEIGHT}V`))).toHaveLength(2);
  const into = links(4, "in");
  expect(into).toHaveLength(3);
  expect(into.every(toNode)).toBe(true);
  expect(into.map((d) => d.slice(0, 6)).sort()).toEqual(
    [0, 1, 2].map((c) => `M${x(c)} 0V`.slice(0, 6)).sort(),
  );
});

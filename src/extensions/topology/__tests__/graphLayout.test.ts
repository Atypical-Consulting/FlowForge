import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type GraphLayout,
  type LayoutCommit,
  type LayoutOptions,
  layoutGraph,
  NO_LINE,
  UNCOMMITTED_LINE,
} from "../lib/graphLayout";

/** "m:a,b a: b:" -> commits, in display order. */
const history = (text: string): LayoutCommit[] =>
  text
    .trim()
    .split(/\s+/)
    .map((entry) => {
      const [oid, parents] = entry.split(":");
      return { oid, parentOids: parents ? parents.split(",") : [] };
    });

const columns = (commits: LayoutCommit[], options?: LayoutOptions) =>
  layoutGraph(commits, options).rows.map((r) => r.column);

/** Follow what is drawn, edge by edge, from every commit to where it ends. */
function drawnParents({ rows }: GraphLayout, commits: LayoutCommit[]) {
  return rows.map((row, child) =>
    row.outgoing.map((column) => {
      const line = row.below[column];
      for (let i = child + 1; i < rows.length; i++) {
        if (rows[i].above[column] !== line)
          throw new Error(`the lane of ${commits[child].oid} is cut`);
        if (rows[i].incoming.includes(column)) return commits[i].oid;
        if (rows[i].below[column] !== line)
          throw new Error(`the lane of ${commits[child].oid} ends nowhere`);
      }
      return "below the last row";
    }),
  );
}

/** What must hold for any history, whatever its shape. */
function expectSound(commits: LayoutCommit[], options?: LayoutOptions) {
  const layout = layoutGraph(commits, options);
  const known = new Set(commits.map((c) => c.oid));
  expect(drawnParents(layout, commits)).toEqual(
    commits.map((c, i) =>
      [...new Set(c.parentOids)].map((p) => {
        const next = commits[i + 1];
        // On the way to their commit, stashes are along the same lane
        if (
          options?.stashes?.has(c.oid) &&
          options.stashes.has(next?.oid) &&
          next.parentOids[0] === p
        )
          return next.oid;
        return known.has(p) ? p : "below the last row";
      }),
    ),
  );
  const problems: string[] = [];
  layout.rows.forEach((row, i) => {
    const check = (ok: boolean, problem: string) => {
      if (!ok) problems.push(`row ${i}: ${problem}`);
    };
    const next = layout.rows[i + 1];
    check(!next || next.above === row.below, "does not meet the next row");
    check(
      (row.above[row.column] ?? NO_LINE) === NO_LINE ||
        row.incoming.includes(row.column),
      "a lane runs through a commit it does not end in",
    );
    row.above.forEach((line, c) => {
      if (row.incoming.includes(c)) check(line !== NO_LINE, "nothing arrives");
      else if (line !== NO_LINE) check(row.below[c] === line, "a lane moves");
    });
    row.below.forEach((line, c) => {
      const beside = row.below[c + 1] ?? NO_LINE;
      check(
        line === NO_LINE ||
          beside === NO_LINE ||
          layout.colors[line] !== layout.colors[beside],
        "two neighbours look the same",
      );
    });
  });
  expect(problems).toEqual([]);
  return layout;
}

describe("layoutGraph", () => {
  it("draws a linear history as one straight line", () => {
    const layout = expectSound(history("c:b b:a a:"));
    expect(layout.rows.map((r) => r.column)).toEqual([0, 0, 0]);
    expect(new Set(layout.rows.map((r) => r.line)).size).toBe(1);
    expect(layout.columnCount).toBe(1);
  });

  it("puts a branch beside the trunk until the commit it started from", () => {
    const commits = history("f2:f1 m2:m1 f1:m1 m1:m0 m0:");
    expectSound(commits, { trunk: "m2" });
    const { rows } = layoutGraph(commits, { trunk: "m2" });
    expect(rows.map((r) => r.column)).toEqual([1, 0, 1, 0, 0]);
    // Two lanes go on side by side, and only bend together at m1.
    expect(rows[3].incoming).toEqual([0, 1]);
    // Nothing leads to the trunk above its first commit.
    expect(rows[0].below[0]).toBe(NO_LINE);
  });

  it("opens a lane for the merged branch, and frees it for the next one", () => {
    const commits = history("n:m,g g:m m:b,f f:b b:a a:");
    const layout = expectSound(commits);
    expect(layout.rows.map((r) => r.column)).toEqual([0, 1, 0, 1, 0, 0]);
    expect(layout.columnCount).toBe(2);
    // Another line of development in the same column has another colour.
    const [g, f] = [layout.rows[1].line, layout.rows[3].line];
    expect(layout.colors[g]).not.toBe(layout.colors[f]);
  });

  it("draws an octopus merge with a lane for each parent", () => {
    const commits = history("o:a,b,c,d d:r c:r b:r a:r r:");
    const { rows } = expectSound(commits);
    expect(rows[0].outgoing).toEqual([0, 1, 2, 3]);
    expect(rows[5].incoming).toEqual([0, 1, 2, 3]);
  });

  it("draws a criss-cross merge without confusing its links", () => {
    expectSound(history("x:m1,m2 m1:a,b m2:b,a a:r b:r r:"));
    expectSound(history("m1:a,b m2:b,a b:r a:r r:"), { trunk: "m2" });
  });

  it("joins the lane that already goes to the parent", () => {
    const { rows } = expectSound(history("t:s m:n,s n:r s:r r:"));
    expect(rows[1].outgoing).toEqual([1, 0]);
  });

  it("ignores a parent listed twice", () => {
    expectSound(history("m:a,a a:"));
  });

  it("starts and ends separate histories without linking them", () => {
    const commits = history("b2:b1 a2:a1 b1: a1: z:");
    const { rows } = expectSound(commits);
    expect(rows.map((r) => r.column)).toEqual([0, 1, 0, 1, 0]);
    expect(rows[4].above).toEqual([]);
  });

  it("continues a lane through the last row when the parent is not there", () => {
    const { rows } = expectSound(history("c:b,missing b:gone"));
    expect(rows[1].below.filter((l) => l !== NO_LINE)).toHaveLength(2);
  });

  it("bends only the shortest way round the other lanes", () => {
    // b is in column 1 of 3; the lane of its merge opens right beside c's.
    const { rows } = expectSound(history("a:ra b:rb,s c:rc s:rb ra: rb: rc:"));
    expect(rows[1].column).toBe(1);
    expect(rows[1].outgoing).toEqual([1, 2]);
  });

  it("links the uncommitted changes to HEAD, whatever is newer", () => {
    const commits = history("n:h f:h h:p p:");
    const options = { trunk: "n", uncommittedOn: "h" };
    const { rows } = expectSound(commits, options);
    expect(rows[0].above).toEqual([UNCOMMITTED_LINE]);
    expect(rows.map((r) => r.column)).toEqual([1, 2, 0, 0]);
    expect(rows[2].incoming).toEqual([0, 1, 2]);
    // Without them, what continues HEAD is on the same straight line.
    expect(columns(commits, { trunk: "n" })).toEqual([0, 1, 0, 0]);
  });

  it("keeps the stashes beside the lines of development", () => {
    // s0 on the tip, s1 and s2 on m, which only they and the tip lead to, s3
    // on the tip of another branch.
    const commits = history("s0:t t:m s3:f f:m s1:m s2:m m:");
    const stashes = new Set(["s0", "s1", "s2", "s3"]);
    const colorOf = (oid: string) => (oid === "f" ? 1 : undefined);
    const { rows, colors } = expectSound(commits, {
      trunk: "t",
      stashes,
      colorOf,
    });
    commits.forEach(({ oid }, i) => {
      expect(rows[i].line === UNCOMMITTED_LINE).toBe(stashes.has(oid));
    });
    expect([rows[1].column, rows[6].column]).toEqual([0, 0]);
    expect(colors[rows[3].line]).toBe(1);
    expect(rows[6].line).toBe(rows[1].line);
  });

  it("keeps to one lane for 100 stashes on one commit", () => {
    const names = Array.from({ length: 100 }, (_, i) => `s${i}`);
    const { rows } = expectSound(
      [
        ...names.map((oid) => ({ oid, parentOids: ["b"] })),
        ...history("b:a a:"),
      ],
      { trunk: "b", stashes: new Set(names) },
    );
    expect(new Set(rows.slice(0, 100).map((r) => r.column))).toEqual(
      new Set([1]),
    );
    expect(rows[100].column).toBe(0);
    expect(rows[100].below).toHaveLength(1);
  });

  it("does not take the lane of the uncommitted changes for a parent", () => {
    const { rows } = expectSound(history("m:x,h x:h h:"), {
      uncommittedOn: "h",
    });
    expect(rows[0].outgoing).not.toContain(0);
  });

  it("gives main and develop their own colours", () => {
    const layout = layoutGraph(history("f:m d:m m:"), {
      trunk: "m",
      colorOf: (oid) => ({ m: 0, d: 1 })[oid],
    });
    expect(layout.colors[layout.rows[1].line]).toBe(1);
    expect(layout.colors[layout.rows[2].line]).toBe(0);
    expect(layout.colors[layout.rows[0].line]).toBeGreaterThan(1);
  });

  it("keeps 100 parallel branches apart, and closes them all", () => {
    const names = Array.from({ length: 100 }, (_, i) => `b${i}`);
    const layout = expectSound([
      ...names.map((n) => ({ oid: n, parentOids: [`${n}'`] })),
      ...names.map((n) => ({ oid: `${n}'`, parentOids: ["root"] })),
      ...history("root:older older:"),
    ]);
    expect(layout.columnCount).toBe(100);
    expect(layout.rows[200].incoming).toHaveLength(100);
    expect(layout.rows[201].above).toHaveLength(1);
  });

  describe("on a random history made with git", () => {
    let dir: string;
    const git = (args: string[], input?: string) =>
      execFileSync("git", args, { cwd: dir, input, encoding: "utf8" });
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "flowforge-graph-"));
      git(["init", "-q"]);
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    it.each([1, 2, 3, 4])(
      "draws exactly the links that git log lists (seed %i)",
      (seed) => {
        let state = seed * 2654435761;
        const below = (n: number) => {
          // mulberry32
          state = (state + 0x6d2b79f5) | 0;
          let t = Math.imul(state ^ (state >>> 15), 1 | state);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) % n;
        };
        const tips: number[] = [];
        let script = "";
        for (let mark = 1; mark <= 600; mark++) {
          const parents = new Set<number>();
          // Mostly one parent, sometimes several, now and then a new root.
          const count =
            below(80) === 0 ? 0 : [1, 1, 1, 1, 1, 2, 2, 4][below(8)];
          for (let i = 0; i < count && tips.length; i++)
            parents.add(tips[below(tips.length)]);
          const [first, ...merged] = parents;
          // Dates go back now and then, as after a rebase.
          const date = 1_700_000_000 + mark * 60 - below(5) * 200;
          script +=
            `commit refs/heads/x${mark}\nmark :${mark}\n` +
            `committer A <a@example.test> ${date} +0000\ndata 1\nx\n` +
            (first ? `from :${first}\n` : "") +
            `${merged.map((m) => `merge :${m}\n`).join("")}\n`;
          const replaced = tips.indexOf(first);
          if (replaced >= 0 && below(5) > 0) tips[replaced] = mark;
          else tips.push(mark);
        }
        git(["fast-import", "--quiet"], script);
        const links = git(["log", "--all", "--date-order", "--format=%H %P"]);
        const commits = links
          .trimEnd()
          .split("\n")
          .map((l) => l.trim().split(" "))
          .map(([oid, ...parentOids]) => ({ oid, parentOids }));
        expect(commits).toHaveLength(600);

        const middle = commits[300].oid;
        for (const options of [
          {},
          { trunk: middle },
          { trunk: commits[0].oid, uncommittedOn: middle },
        ]) {
          const { rows, colors } = expectSound(commits, options);
          // The first page is laid out the same before the others arrive.
          const page = expectSound(commits.slice(0, 250), options);
          expect(rows.slice(0, 250)).toEqual(page.rows);
          expect(colors.slice(0, page.colors.length)).toEqual(page.colors);
        }
      },
    );
  });
});

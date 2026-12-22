/** The Gitflow graph of the home page: what FlowForge does, without a repo. */

export const lanes = [
  "main",
  "hotfix",
  "release",
  "develop",
  "feature",
] as const;
export type Lane = (typeof lanes)[number];
export type Kind = "feature" | "release" | "hotfix";

export interface Commit {
  /** Its column, and its place in `commits`. */
  id: number;
  lane: Lane;
  parents: number[];
  tag?: string;
}

export interface Bench {
  commits: Commit[];
  flow: { kind: Kind; name: string } | null;
  version: [number, number, number];
  features: number;
  /** What the last click would have been in a terminal. */
  commands: string[];
  said: string;
}

const names = ["checkout", "wishlist", "invoices", "dark-mode", "export"];

const last = (commits: Commit[], lane: Lane) =>
  commits.findLast((c) => c.lane === lane)?.id ?? 0;

function add(
  commits: Commit[],
  lane: Lane,
  parents: number[],
  tag?: string,
): Commit[] {
  return [...commits, { id: commits.length, lane, parents, tag }];
}

export function start(bench: Bench, kind: Kind): Bench {
  if (bench.flow) return bench;
  const [major, minor, patch] = bench.version;
  const name = {
    feature: names[bench.features % names.length],
    release: `${major}.${minor + 1}.0`,
    hotfix: `${major}.${minor}.${patch + 1}`,
  }[kind];
  const base: Lane = kind === "hotfix" ? "main" : "develop";
  let commits = add(bench.commits, kind, [last(bench.commits, base)]);
  commits = add(commits, kind, [commits.length - 1]);
  return {
    ...bench,
    commits,
    flow: { kind, name },
    features: bench.features + (kind === "feature" ? 1 : 0),
    commands: [`git checkout ${base}`, `git checkout -b ${kind}/${name}`],
    said: `${kind}/${name} starts from ${base}. You commit your work on it.`,
  };
}

export function finish(bench: Bench): Bench {
  if (!bench.flow) return bench;
  const { kind, name } = bench.flow;
  const branch = `${kind}/${name}`;
  const tip = last(bench.commits, kind);
  const merge = (commits: Commit[], into: Lane, tag?: string) =>
    add(commits, into, [last(commits, into), tip], tag);

  if (kind === "feature")
    return {
      ...bench,
      commits: merge(bench.commits, "develop"),
      flow: null,
      commands: [
        "git checkout develop",
        `git merge --no-ff ${branch}`,
        `git branch -d ${branch}`,
      ],
      said: `${branch} is merged into develop, and the branch is deleted.`,
    };
  return {
    ...bench,
    commits: merge(merge(bench.commits, "main", `v${name}`), "develop"),
    flow: null,
    version: name.split(".").map(Number) as Bench["version"],
    commands: [
      "git checkout main",
      `git merge --no-ff ${branch}`,
      `git tag -a v${name}`,
      "git checkout develop",
      `git merge --no-ff ${branch}`,
      `git branch -d ${branch}`,
    ],
    said: `${branch} is merged into main and develop, and main is tagged v${name}.`,
  };
}

/** A feature merged, and a release that waits to be finished. */
export function opening(): Bench {
  let commits = add([], "main", [], "v1.0.0");
  commits = add(commits, "develop", [0]);
  const empty: Bench = {
    commits,
    flow: null,
    version: [1, 0, 0],
    features: 0,
    commands: [],
    said: "",
  };
  return {
    ...start(finish(start(empty, "feature")), "release"),
    said: "release/1.1.0 is ready. Finish it.",
  };
}

export const step = 88;
export const laneHeight = 54;

export const position = (c: Commit) => ({
  x: c.id * step,
  y: lanes.indexOf(c.lane) * laneHeight,
});

export interface Edge {
  key: string;
  /** The column where it ends. */
  at: number;
  lane: Lane;
  path: string;
}

/** Leaves its lane at once when it branches, at the last moment to merge. */
export function edges(commits: Commit[]): Edge[] {
  return commits.flatMap((commit) =>
    commit.parents.map((id, i) => {
      const parent = commits[id];
      const a = position(parent);
      const b = position(commit);
      const merges = i > 0;
      const bend = step * 0.9;
      const curve = (from: number, to: number) =>
        `C${from + bend * 0.55} ${a.y} ${to - bend * 0.55} ${b.y} ${to} ${b.y}`;
      const path =
        a.y === b.y
          ? `M${a.x} ${a.y}H${b.x}`
          : merges
            ? `M${a.x} ${a.y}H${b.x - bend}${curve(b.x - bend, b.x)}`
            : `M${a.x} ${a.y}${curve(a.x, a.x + bend)}H${b.x}`;
      return {
        key: `${id}-${commit.id}`,
        at: commit.id,
        lane: merges ? parent.lane : commit.lane,
        path,
      };
    }),
  );
}

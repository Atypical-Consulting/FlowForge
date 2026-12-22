import type { GraphRef } from "../../../bindings";
import type { GraphHeads } from "../../../core/stores/domain/git-ops/topology.slice";

/** One pill in front of a subject. */
export interface RefLabel {
  /** `main`, `origin/main`, `v1.0.0`, `stash@{0}`, or `HEAD` when it is detached */
  name: string;
  kind: "head" | GraphRef["kind"];
  /** Remotes that have this local branch at the same commit. */
  remotes: string[];
  /** The branch that is checked out, or the detached HEAD. */
  isCurrent: boolean;
}

const ORDER = { head: 0, branch: 1, remote: 2, tag: 3, stash: 4 };

/** The pills of every commit that has some, the current branch first. */
export function labelsByCommit({
  refs,
  head,
  headBranch,
}: Pick<GraphHeads, "refs" | "head" | "headBranch">): Map<string, RefLabel[]> {
  const byCommit = new Map<string, RefLabel[]>();
  const add = (oid: string, label: RefLabel) => {
    const labels = byCommit.get(oid);
    if (labels) labels.push(label);
    else byCommit.set(oid, [label]);
  };
  const labelOf = ({ name, kind }: GraphRef): RefLabel => ({
    name,
    kind,
    remotes: [],
    isCurrent: kind === "branch" && name === headBranch,
  });

  if (head && !headBranch)
    add(head, { name: "HEAD", kind: "head", remotes: [], isCurrent: true });
  for (const ref of refs) {
    if (ref.kind !== "remote") add(ref.oid, labelOf(ref));
  }
  for (const ref of refs) {
    if (ref.kind !== "remote") continue;
    const branch = ref.remote && ref.name.slice(ref.remote.length + 1);
    const local = byCommit
      .get(ref.oid)
      ?.find((l) => l.kind === "branch" && l.name === branch);
    if (local && ref.remote) local.remotes.push(ref.remote);
    else add(ref.oid, labelOf(ref));
  }
  for (const labels of byCommit.values())
    labels.sort(
      (a, b) =>
        Number(b.isCurrent) - Number(a.isCurrent) ||
        ORDER[a.kind] - ORDER[b.kind],
    );
  return byCommit;
}

/** What the icons of the pill say, in words. */
export function describeLabel({ name, kind, remotes, isCurrent }: RefLabel) {
  if (kind === "head") return "HEAD (detached)";
  const what = {
    branch: "Branch",
    remote: "Remote branch",
    tag: "Tag",
    stash: "Stash",
  }[kind];
  return [
    `${what} ${name}`,
    isCurrent && "checked out",
    remotes.length > 0 && `also on ${remotes.join(", ")}`,
  ]
    .filter(Boolean)
    .join(", ");
}

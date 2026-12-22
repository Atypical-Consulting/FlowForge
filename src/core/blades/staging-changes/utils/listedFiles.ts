import type { FileChange, StagingStatus } from "../../../../bindings";

export const isConflicted = (file: FileChange) => file.status === "conflicted";

/** The files left in each section by the filter and the conflicts toggle. */
export function listedFiles(
  status: StagingStatus,
  filter: string,
  conflictsOnly: boolean,
): StagingStatus {
  // The toggle disappears with the last conflict, so its filter must too.
  const onlyConflicts =
    conflictsOnly && [...status.staged, ...status.unstaged].some(isConflicted);
  const text = filter.toLowerCase();
  const listed = (files: FileChange[]) =>
    files.filter(
      (f) =>
        f.path.toLowerCase().includes(text) &&
        (!onlyConflicts || isConflicted(f)),
    );
  return {
    staged: listed(status.staged),
    unstaged: listed(status.unstaged),
    untracked: listed(status.untracked),
  };
}

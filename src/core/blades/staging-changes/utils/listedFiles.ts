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

/** Exactly which files the button of a section takes; add "files" to it. */
export function sectionActionLabel(
  section: "staged" | "unstaged" | "untracked",
  isFiltered: boolean,
): string {
  const verb = section === "staged" ? "Unstage" : "Stage";
  if (isFiltered) return `${verb} listed`;
  return {
    staged: "Unstage all",
    unstaged: "Stage all changed",
    untracked: "Stage all untracked",
  }[section];
}

/** A file as listed: a partially staged one is in two sections. */
export interface StagingEntry {
  file: FileChange;
  section: "staged" | "unstaged" | "untracked";
}

import type {
  DiffHunk,
  DiffHunkDetail,
  DiffLine,
  LineRange,
} from "../../../../bindings";

/**
 * Find which hunk a given line number belongs to (in the modified/new editor).
 * Uses newStart and newLines from hunk data.
 * Returns the hunk index, or -1 if no hunk contains the line.
 */
export function findHunkForLine(
  hunks: DiffHunkDetail[] | DiffHunk[],
  lineNumber: number,
): number {
  return hunks.findIndex(
    (h) => lineNumber >= h.newStart && lineNumber < h.newStart + h.newLines,
  );
}

/**
 * Identity of a changed line. Additions are numbered in the new file and
 * deletions in the old one, so a bare number can mean two different lines.
 */
export type LineId = `+${number}` | `-${number}`;

/** The identity of a changed line, or null for a context line. */
export function lineId(line: DiffLine): LineId | null {
  if (line.origin === "addition" && line.newLineno != null)
    return `+${line.newLineno}`;
  if (line.origin === "deletion" && line.oldLineno != null)
    return `-${line.oldLineno}`;
  return null;
}

/** Identities of the changed lines of a hunk, in diff order. */
export function changedLineIds(hunk: DiffHunkDetail): LineId[] {
  return hunk.lines.map(lineId).filter((id) => id !== null);
}

/** The selected lines of a hunk, in the form the backend expects. */
export function selectedRanges(
  hunk: DiffHunkDetail,
  selected: ReadonlySet<LineId>,
): LineRange[] {
  return changedLineIds(hunk)
    .filter((id) => selected.has(id))
    .map((id) => {
      const line = Number(id.slice(1));
      return {
        start: line,
        end: line,
        kind: id.startsWith("+") ? "addition" : "deletion",
      };
    });
}

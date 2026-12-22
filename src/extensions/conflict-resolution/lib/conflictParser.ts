import type { ConflictHunk, ResolutionChoice } from "../types";

/** What a choice puts in the file, given both sides of a conflict. */
export function resolvedText(
  hunk: Pick<ConflictHunk, "oursContent" | "theirsContent">,
  choice: ResolutionChoice,
): string {
  const { oursContent: ours, theirsContent: theirs } = hunk;
  if (choice === "ours") return ours;
  if (choice === "theirs") return theirs;
  // Both: the first side may lack its final newline at the end of the file.
  const separator = ours === "" || ours.endsWith("\n") ? "" : "\n";
  return ours + separator + theirs;
}

/**
 * Parse the conflicts of a working tree file, as left by git.
 *
 * Line endings are kept as they are, and the common ancestor that the diff3
 * styles add after `|||||||` belongs to neither side.
 */
export function parseConflictMarkers(content: string): ConflictHunk[] {
  const lines = content.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const hunks: ConflictHunk[] = [];
  const isMarker = (line: string, char: string) =>
    line.startsWith(char.repeat(7)) && /^(\s|$)/.test(line.slice(7));

  let start = -1;
  let side: "ours" | "base" | "theirs" = "ours";
  let ours = "";
  let theirs = "";

  lines.forEach((line, i) => {
    if (isMarker(line, "<")) {
      start = i;
      side = "ours";
      ours = "";
      theirs = "";
    } else if (start < 0) {
      return;
    } else if (side === "ours" && isMarker(line, "|")) {
      side = "base";
    } else if (side !== "theirs" && isMarker(line, "=")) {
      side = "theirs";
    } else if (side === "theirs" && isMarker(line, ">")) {
      hunks.push({
        id: `hunk-${hunks.length}`,
        startLine: start + 1,
        endLine: i + 1,
        oursContent: ours,
        theirsContent: theirs,
        markers: lines.slice(start, i + 1).join(""),
        resolution: null,
      });
      start = -1;
    } else if (side === "ours") {
      ours += line;
    } else if (side === "theirs") {
      theirs += line;
    }
  });

  return hunks;
}

/** Whether any part of a conflict marker is left, even a broken one. */
export function hasConflictMarkers(content: string): boolean {
  return /^(<{7}|>{7})(\s|$)/m.test(content);
}

/** Replace each resolved conflict of `content`, leaving the others marked. */
export function buildResolvedContent(
  content: string,
  hunks: ConflictHunk[],
): string {
  let result = "";
  let rest = content;
  for (const hunk of hunks) {
    const markers = hunk.markers ?? "";
    const at = rest.indexOf(markers);
    result += rest.slice(0, at);
    // A manual ("custom") resolution only exists in the edited text.
    result +=
      hunk.resolution && hunk.resolution !== "custom"
        ? resolvedText(hunk, hunk.resolution)
        : markers;
    rest = rest.slice(at + markers.length);
  }
  return result + rest;
}

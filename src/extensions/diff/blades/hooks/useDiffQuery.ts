import { queryOptions, useQuery } from "@tanstack/react-query";
import { commands } from "../../../../bindings";
import type { DiffSource } from "../types";

const CONTEXT_LINES = 3;

export function diffQuery(source: DiffSource) {
  return queryOptions({
    queryKey:
      source.mode === "commit"
        ? ["commitFileDiff", source.oid, source.filePath, CONTEXT_LINES]
        : ["fileDiff", source.filePath, source.staged, CONTEXT_LINES],
    queryFn: () =>
      source.mode === "commit"
        ? commands.getCommitFileDiff(source.oid, source.filePath, CONTEXT_LINES)
        : commands.getFileDiff(source.filePath, source.staged, CONTEXT_LINES),
    staleTime: source.mode === "commit" ? 60000 : 2000,
    // Like the file list, follow edits made outside the app.
    refetchInterval: source.mode === "commit" ? false : 2000,
  });
}

export function hunksQuery(filePath: string, staged: boolean) {
  return queryOptions({
    queryKey: ["fileDiffHunks", filePath, staged],
    queryFn: () => commands.getFileDiffHunks(filePath, staged),
    staleTime: 2000,
    refetchInterval: 2000,
  });
}

export const useDiffQuery = (source: DiffSource) => useQuery(diffQuery(source));

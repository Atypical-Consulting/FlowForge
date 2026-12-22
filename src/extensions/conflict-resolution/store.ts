import { create } from "zustand";
import { getErrorMessage } from "@/core/lib/errors";
import { invalidateRepositoryQueries } from "@/core/lib/repositoryRefresh";
import { useGitOpsStore } from "@/core/stores/domain/git-ops";
import { trackRepository } from "@/core/stores/domain/git-ops/trackRepository";
import { registerStoreForReset } from "@/framework/stores/registry";
import { toast } from "@/framework/stores/toast";
import { type ConflictSide, commands } from "../../bindings";
import {
  buildResolvedContent,
  hasConflictMarkers,
  parseConflictMarkers,
  resolvedText,
} from "./lib/conflictParser";
import type {
  ConflictFile,
  ConflictHunk,
  FileResolutionStatus,
  ResolutionChoice,
  UndoEntry,
} from "./types";

function deriveStatus(hunks: ConflictHunk[]): FileResolutionStatus {
  const resolved = hunks.filter((h) => h.resolution !== null).length;
  if (resolved === 0) return "unresolved";
  if (resolved === hunks.length) return "resolved";
  return "partially-resolved";
}

/**
 * Bring the hunks in line with the result text: conflicts nobody chose a side
 * for count as resolved ("custom") once the text was merged by hand, here or
 * in another editor.
 */
function syncManualResolution(
  file: ConflictFile,
  resultContent: string,
): Pick<ConflictFile, "hunks" | "resultContent" | "status"> {
  const { oursFullContent: ours, theirsFullContent: theirs } = file;
  const wholeFile = file.hunks.some((h) => h.markers === undefined);
  const untouched =
    resultContent === ours ||
    // One side deleted the file: git left the other one, undecided.
    ((!ours || !theirs) && resultContent === file.workingContent);
  const manual =
    !hasConflictMarkers(resultContent) && !(wholeFile && untouched);
  const hunks = file.hunks.map((h) =>
    h.resolution === null || h.resolution === "custom"
      ? { ...h, resolution: manual ? ("custom" as const) : null }
      : h,
  );
  return { hunks, resultContent, status: deriveStatus(hunks) };
}

function createPlaceholder(path: string): ConflictFile {
  return {
    path,
    loaded: false,
    status: "unresolved",
    hunks: [],
    oursFullContent: "",
    theirsFullContent: "",
    baseFullContent: "",
    workingContent: "",
    resultContent: "",
    undoStack: [],
    oursName: "HEAD",
    theirsName: "MERGE_HEAD",
  };
}

/** The file as git left it, conflict markers included; null if unreadable. */
async function readWorkingFile(path: string): Promise<string | null> {
  try {
    const result = await commands.getFileDiff(path, false, 0);
    return result.status === "ok" && !result.data.isBinary
      ? result.data.newContent
      : null;
  } catch {
    return null;
  }
}

function samePaths(files: Map<string, ConflictFile>, paths: string[]): boolean {
  if (files.size !== paths.length) return false;
  let i = 0;
  for (const key of files.keys()) {
    if (key !== paths[i++]) return false;
  }
  return true;
}

function unknownErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error ?? "Unknown error");
}

const isStillOpen = () => trackRepository(useGitOpsStore.getState);

/** Files being written, so a double click does not resolve one twice. */
const resolving = new Set<string>();

/** Resolve one file in the repository, then drop it from the list. */
async function finishResolving(
  filePath: string,
  resolve: () => ReturnType<typeof commands.resolveConflictFile>,
): Promise<boolean> {
  if (resolving.has(filePath)) return false;
  resolving.add(filePath);
  try {
    return await writeResolution(filePath, resolve);
  } finally {
    resolving.delete(filePath);
  }
}

async function writeResolution(
  filePath: string,
  resolve: () => ReturnType<typeof commands.resolveConflictFile>,
): Promise<boolean> {
  const isSameRepository = isStillOpen();
  let result: Awaited<ReturnType<typeof resolve>>;
  try {
    result = await resolve();
  } catch (error) {
    console.error("Failed to resolve conflict:", error);
    toast.error(`Failed to resolve ${filePath}: ${unknownErrorMessage(error)}`);
    return false;
  }
  if (result.status === "error") {
    console.error("Failed to resolve conflict:", result.error);
    toast.error(
      `Failed to resolve ${filePath}: ${getErrorMessage(result.error)}`,
    );
    return false;
  }

  toast.success(`${filePath} resolved and staged`);
  if (!isSameRepository()) return true;
  useConflictStore.setState((state) => {
    const files = new Map(state.files);
    files.delete(filePath);
    const { activeFilePath } = state;
    return {
      files,
      activeFilePath: activeFilePath === filePath ? null : activeFilePath,
    };
  });
  // The file left the index conflict set and is now staged: refresh the
  // staging blade, repo status and the conflict list query.
  invalidateRepositoryQueries();
  return true;
}

interface ConflictStore {
  files: Map<string, ConflictFile>;
  activeFilePath: string | null;
  /** Path whose ours/theirs content is currently being fetched. */
  loadingPath: string | null;
  /** Why the list could not be read, so that it is not taken for empty. */
  listError: string | null;

  // Actions
  /**
   * Refresh the conflicted-file list from the index. Resolves with the list
   * of conflicted paths (never undefined, so it can back a TanStack query).
   * On backend failure the current list is kept and returned.
   */
  loadConflictFiles: () => Promise<string[]>;
  /**
   * Make `path` the active file and fetch its ours/theirs/base content unless
   * it is already loaded. Re-selecting a loaded file never discards the
   * user's resolution progress. Resolves with the file, or null on failure.
   */
  openConflictFile: (path: string) => Promise<ConflictFile | null>;
  resolveHunk: (
    filePath: string,
    hunkId: string,
    choice: ResolutionChoice,
  ) => void;
  undoHunkResolution: (filePath: string) => void;
  updateResultContent: (filePath: string, content: string) => void;
  resetFile: (filePath: string) => void;
  /**
   * Write the result content to the working tree and stage the file. Resolves
   * with true on success; every failure is reported with a toast.
   */
  markFileResolved: (filePath: string) => Promise<boolean>;
  /** Resolve the file with one side as committed, its deletion included. */
  takeSide: (filePath: string, side: ConflictSide) => Promise<boolean>;
  getActiveFile: () => ConflictFile | undefined;

  // Derived
  conflictCount: () => number;
  isFileFullyResolved: (filePath: string) => boolean;
}

export const useConflictStore = create<ConflictStore>()((set, get) => ({
  files: new Map(),
  activeFilePath: null,
  loadingPath: null,
  listError: null,

  loadConflictFiles: async () => {
    const isSameRepository = isStillOpen();
    let result: Awaited<ReturnType<typeof commands.listConflictFiles>>;
    try {
      result = await commands.listConflictFiles();
    } catch (error) {
      console.error("Failed to list conflict files:", error);
      if (isSameRepository()) set({ listError: unknownErrorMessage(error) });
      return Array.from(get().files.keys());
    }
    if (result.status === "error") {
      console.error("Failed to list conflict files:", result.error);
      if (isSameRepository()) set({ listError: getErrorMessage(result.error) });
      return Array.from(get().files.keys());
    }

    if (!isSameRepository()) return Array.from(get().files.keys());
    if (get().listError) set({ listError: null });
    const paths = result.data;
    const current = get().files;

    // Same list as before: keep the same Map instance so subscribers (blade,
    // toolbar badge) are not re-rendered on every poll.
    if (samePaths(current, paths)) return paths;

    const files = new Map<string, ConflictFile>();
    for (const path of paths) {
      // Preserve existing file data (content, resolutions) if already loaded
      files.set(path, current.get(path) ?? createPlaceholder(path));
    }

    const { activeFilePath } = get();
    set({
      files,
      activeFilePath:
        activeFilePath && files.has(activeFilePath) ? activeFilePath : null,
    });
    return paths;
  },

  openConflictFile: async (path: string) => {
    const existing = get().files.get(path);
    const untouched =
      existing?.undoStack.length === 0 &&
      existing.resultContent === existing.workingContent;
    // Read an untouched file again: it may have changed on disk meanwhile.
    if (existing?.loaded && !untouched) {
      if (get().activeFilePath !== path) set({ activeFilePath: path });
      return existing;
    }

    set({
      activeFilePath: path,
      loadingPath: existing?.loaded ? get().loadingPath : path,
    });

    const isSameRepository = isStillOpen();
    const finishLoading = () => {
      if (get().loadingPath === path) set({ loadingPath: null });
    };

    let result: Awaited<ReturnType<typeof commands.getConflictContent>>;
    try {
      result = await commands.getConflictContent(path);
    } catch (error) {
      finishLoading();
      console.error("Failed to get conflict content:", error);
      toast.error(
        `Failed to load conflict ${path}: ${unknownErrorMessage(error)}`,
      );
      return null;
    }
    if (result.status === "error") {
      finishLoading();
      console.error("Failed to get conflict content:", result.error);
      toast.error(
        `Failed to load conflict ${path}: ${getErrorMessage(result.error)}`,
      );
      return null;
    }

    const data = result.data;
    const oursContent = data.ours ?? "";
    const theirsContent = data.theirs ?? "";
    const baseContent = data.base ?? "";

    // The markers in the working tree file delimit the real conflicts; around
    // them git has already merged both sides. Without any (a deleted side, a
    // custom merge driver...) the choice is between whole files.
    const workingContent = (await readWorkingFile(path)) ?? oursContent;
    const hunks = parseConflictMarkers(workingContent);
    const deletedBy =
      data.ours === null ? "ours" : data.theirs === null ? "theirs" : undefined;
    if (hunks.length === 0 && (deletedBy || oursContent !== theirsContent)) {
      hunks.push({
        id: "hunk-0",
        startLine: 1,
        endLine: Math.max(
          oursContent.split("\n").length,
          theirsContent.split("\n").length,
        ),
        oursContent,
        theirsContent,
        resolution: null,
      });
    }

    let blocked: string | undefined;
    if (/[\0\uFFFD]/.test(oursContent + theirsContent)) {
      // Blobs are decoded lossily: writing them back would destroy the file.
      blocked = "This is not a text file (or not UTF-8). Pick a version.";
    } else if (data.ours === null && data.theirs === null) {
      blocked = "Both branches removed or renamed this file.";
    }

    if (!isSameRepository()) return null;
    const file: ConflictFile = {
      path,
      loaded: true,
      blocked,
      deletedBy,
      status: deriveStatus(hunks),
      hunks,
      oursFullContent: oursContent,
      theirsFullContent: theirsContent,
      baseFullContent: baseContent,
      workingContent,
      resultContent: workingContent,
      undoStack: [],
      oursName: data.oursName,
      theirsName: data.theirsName,
    };

    // Resolved further while it was being read again: keep that work.
    const current = get().files.get(path);
    if (existing?.loaded && current && current !== existing) return current;

    const files = new Map(get().files);
    Object.assign(file, syncManualResolution(file, workingContent));
    files.set(path, file);
    set({
      files,
      loadingPath: get().loadingPath === path ? null : get().loadingPath,
    });
    return file;
  },

  resolveHunk: (filePath: string, hunkId: string, choice: ResolutionChoice) => {
    const files = new Map(get().files);
    const file = files.get(filePath);
    if (!file) return;

    const hunkIndex = file.hunks.findIndex((h) => h.id === hunkId);
    if (hunkIndex === -1) return;

    // Push undo entry
    const undoEntry: UndoEntry = {
      hunkId,
      previousResolution: file.hunks[hunkIndex].resolution,
      previousResultContent: file.resultContent,
    };

    const updatedHunks = file.hunks.map((h) =>
      h.id === hunkId ? { ...h, resolution: choice } : h,
    );

    const hunk = updatedHunks[hunkIndex];
    const parts = file.resultContent.split(hunk.markers ?? "\0");
    let newResultContent: string;
    if (!hunk.markers) {
      newResultContent = resolvedText(hunk, choice);
    } else if (parts.length === 2) {
      // Still marked in the result: replace it there, keeping manual edits.
      newResultContent = parts.join(resolvedText(hunk, choice));
    } else {
      newResultContent = buildResolvedContent(
        file.workingContent,
        updatedHunks,
      );
    }

    const updatedFile: ConflictFile = {
      ...file,
      ...syncManualResolution(
        { ...file, hunks: updatedHunks },
        newResultContent,
      ),
      undoStack: [...file.undoStack, undoEntry],
    };

    files.set(filePath, updatedFile);
    set({ files });
  },

  undoHunkResolution: (filePath: string) => {
    const files = new Map(get().files);
    const file = files.get(filePath);
    if (!file || file.undoStack.length === 0) return;

    const lastUndo = file.undoStack[file.undoStack.length - 1];
    const updatedHunks = file.hunks.map((h) =>
      h.id === lastUndo.hunkId
        ? { ...h, resolution: lastUndo.previousResolution }
        : h,
    );

    const updatedFile: ConflictFile = {
      ...file,
      hunks: updatedHunks,
      resultContent: lastUndo.previousResultContent,
      status: deriveStatus(updatedHunks),
      undoStack: file.undoStack.slice(0, -1),
    };

    files.set(filePath, updatedFile);
    set({ files });
  },

  updateResultContent: (filePath: string, content: string) => {
    const files = new Map(get().files);
    const file = files.get(filePath);
    if (!file) return;

    files.set(filePath, { ...file, ...syncManualResolution(file, content) });
    set({ files });
  },

  resetFile: (filePath: string) => {
    const files = new Map(get().files);
    const file = files.get(filePath);
    if (!file) return;

    const resetHunks = file.hunks.map((h) => ({
      ...h,
      resolution: null as ResolutionChoice | null,
    }));

    files.set(filePath, {
      ...file,
      ...syncManualResolution(
        { ...file, hunks: resetHunks },
        file.workingContent,
      ),
      undoStack: [],
    });
    set({ files });
    toast.info(`Reset: ${filePath}`);
  },

  markFileResolved: async (filePath: string) => {
    const file = get().files.get(filePath);
    if (!file) {
      toast.error(`Cannot resolve ${filePath}: not in the conflict list`);
      return false;
    }
    if (!file.loaded) {
      toast.error(`Cannot resolve ${filePath}: conflict content not loaded`);
      return false;
    }

    if (file.blocked) {
      toast.error(`Cannot resolve ${filePath}: ${file.blocked}`);
      return false;
    }

    const isSameRepository = isStillOpen();
    const onDisk = await readWorkingFile(filePath);
    // Resolved by a first click, or the repository open now is another one,
    // which may well have a file of the same name.
    if (!isSameRepository() || !get().files.has(filePath)) return false;
    if (onDisk !== null && onDisk !== file.workingContent) {
      const files = new Map(get().files);
      const updated = {
        ...file,
        workingContent: onDisk,
        hunks: parseConflictMarkers(onDisk),
        undoStack: [],
      };
      files.set(filePath, {
        ...updated,
        ...syncManualResolution(updated, file.resultContent),
      });
      set({ files });
      toast.error(
        `${filePath} changed on disk since it was opened. Mark it as resolved again to overwrite it, or reset it to load that version.`,
      );
      return false;
    }

    // An empty text is not a deletion: let the backend take that side.
    const { deletedBy } = file;
    const deletes =
      file.resultContent === "" &&
      file.hunks.some((h) => deletedBy && h.resolution === deletedBy);
    return finishResolving(filePath, () =>
      deletes && deletedBy
        ? commands.resolveConflictWithSide(filePath, deletedBy)
        : commands.resolveConflictFile(filePath, file.resultContent),
    );
  },

  takeSide: (filePath, side) =>
    finishResolving(filePath, () =>
      commands.resolveConflictWithSide(filePath, side),
    ),

  getActiveFile: () => {
    const { files, activeFilePath } = get();
    return activeFilePath ? files.get(activeFilePath) : undefined;
  },

  conflictCount: () => {
    return get().files.size;
  },

  isFileFullyResolved: (filePath: string) => {
    const file = get().files.get(filePath);
    if (!file || !file.loaded || file.blocked) return false;
    return (
      file.hunks.every((h) => h.resolution !== null) &&
      !hasConflictMarkers(file.resultContent)
    );
  },
}));

registerStoreForReset(useConflictStore);

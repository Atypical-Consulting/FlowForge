import type { StateCreator } from "zustand";
import type { FileChange } from "../../../../bindings";
import type { UIStore } from "./index";
import type { UIStateMiddleware } from "./types";

type ViewMode = "tree" | "flat";

export interface StagingSlice {
  stagingSelectedFile: FileChange | null;
  stagingSelectedSection: "staged" | "unstaged" | "untracked" | null;
  stagingViewMode: ViewMode;
  /** Text the paths of the listed files must contain. */
  stagingFilter: string;
  stagingConflictsOnly: boolean;
  /** The diff covers the list, the commit form and the sidebar. */
  stagingDiffExpanded: boolean;
  stagingScrollPositions: Record<string, number>;
  stagingFileListScrollTop: number;
  selectFile: (
    file: FileChange | null,
    section?: "staged" | "unstaged" | "untracked",
  ) => void;
  setStagingViewMode: (mode: ViewMode) => void;
  setStagingFilter: (filter: string) => void;
  setStagingDiffExpanded: (expanded: boolean) => void;
  setStagingConflictsOnly: (conflictsOnly: boolean) => void;
  saveStagingScrollPosition: (filePath: string, scrollTop: number) => void;
  setStagingFileListScrollTop: (top: number) => void;
  clearStagingScrollPositions: () => void;
  pruneStagingScrollPositions: (currentPaths: string[]) => void;
}

export const createStagingSlice: StateCreator<
  UIStore,
  UIStateMiddleware,
  [],
  StagingSlice
> = (set) => ({
  stagingSelectedFile: null,
  stagingSelectedSection: null,
  stagingViewMode: "tree",
  stagingFilter: "",
  stagingConflictsOnly: false,
  stagingDiffExpanded: false,
  stagingScrollPositions: {},
  stagingFileListScrollTop: 0,
  selectFile: (file, section) =>
    set(
      { stagingSelectedFile: file, stagingSelectedSection: section ?? null },
      false,
      "uiState:staging/selectFile",
    ),
  setStagingViewMode: (mode) =>
    set({ stagingViewMode: mode }, false, "uiState:staging/setViewMode"),
  setStagingFilter: (filter) =>
    set({ stagingFilter: filter }, false, "uiState:staging/setFilter"),
  setStagingDiffExpanded: (expanded) =>
    set(
      { stagingDiffExpanded: expanded },
      false,
      "uiState:staging/setDiffExpanded",
    ),
  setStagingConflictsOnly: (conflictsOnly) =>
    set(
      { stagingConflictsOnly: conflictsOnly },
      false,
      "uiState:staging/setConflictsOnly",
    ),
  saveStagingScrollPosition: (filePath, scrollTop) =>
    set(
      (state) => ({
        stagingScrollPositions: {
          ...state.stagingScrollPositions,
          [filePath]: scrollTop,
        },
      }),
      false,
      "uiState:staging/saveScrollPosition",
    ),
  setStagingFileListScrollTop: (top) =>
    set(
      { stagingFileListScrollTop: top },
      false,
      "uiState:staging/setFileListScrollTop",
    ),
  clearStagingScrollPositions: () =>
    set(
      { stagingScrollPositions: {}, stagingFileListScrollTop: 0 },
      false,
      "uiState:staging/clearScrollPositions",
    ),
  pruneStagingScrollPositions: (currentPaths) =>
    set(
      (state) => {
        const allowed = new Set(currentPaths);
        const pruned: Record<string, number> = {};
        for (const [path, scrollTop] of Object.entries(
          state.stagingScrollPositions,
        )) {
          if (allowed.has(path)) {
            pruned[path] = scrollTop;
          }
        }
        return { stagingScrollPositions: pruned };
      },
      false,
      "uiState:staging/pruneScrollPositions",
    ),
});

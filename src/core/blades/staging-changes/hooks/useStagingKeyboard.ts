import { useHotkeys } from "react-hotkeys-hook";
import type { FileChange } from "../../../../bindings";
import { useUIStore as useStagingStore } from "../../../stores/domain/ui-state";

interface UseStagingKeyboardOptions {
  allFiles: Array<{
    file: FileChange;
    section: "staged" | "unstaged" | "untracked";
  }>;
  enabled: boolean;
  onExpand?: () => void;
  onToggleStage?: () => void;
}

/**
 * On the name of a file, Enter and Space are for that file, as in the list.
 * Folder rows and buttons handle Enter and Space themselves. The library's
 * `enableOnFormTags` filter covers neither, so without this check activating
 * one would also open or stage the selected file.
 */
function isOnButton(e: KeyboardEvent): boolean {
  const focused = (e.target ?? document.activeElement) as Element | null;
  return !!focused?.closest('button:not([data-file-row]), [role="button"]');
}

export function useStagingKeyboard({
  allFiles,
  enabled,
  onExpand,
  onToggleStage,
}: UseStagingKeyboardOptions): void {
  const { stagingSelectedFile, stagingSelectedSection, selectFile } =
    useStagingStore();

  const currentIndex = allFiles.findIndex(
    (item) =>
      item.file.path === stagingSelectedFile?.path &&
      item.section === stagingSelectedSection,
  );

  useHotkeys(
    "down",
    (e) => {
      e.preventDefault();
      if (currentIndex < allFiles.length - 1) {
        const next = allFiles[currentIndex + 1];
        selectFile(next.file, next.section);
      }
    },
    { enabled, enableOnFormTags: false },
    [currentIndex, allFiles, selectFile],
  );

  useHotkeys(
    "j",
    (e) => {
      e.preventDefault();
      if (currentIndex < allFiles.length - 1) {
        const next = allFiles[currentIndex + 1];
        selectFile(next.file, next.section);
      }
    },
    { enabled, enableOnFormTags: false },
    [currentIndex, allFiles, selectFile],
  );

  useHotkeys(
    "up",
    (e) => {
      e.preventDefault();
      if (currentIndex > 0) {
        const prev = allFiles[currentIndex - 1];
        selectFile(prev.file, prev.section);
      }
    },
    { enabled, enableOnFormTags: false },
    [currentIndex, allFiles, selectFile],
  );

  useHotkeys(
    "k",
    (e) => {
      e.preventDefault();
      if (currentIndex > 0) {
        const prev = allFiles[currentIndex - 1];
        selectFile(prev.file, prev.section);
      }
    },
    { enabled, enableOnFormTags: false },
    [currentIndex, allFiles, selectFile],
  );

  useHotkeys(
    "enter",
    (e) => {
      if (isOnButton(e)) return;
      e.preventDefault();
      if (stagingSelectedFile) {
        onExpand?.();
      }
    },
    { enabled, enableOnFormTags: false },
    [stagingSelectedFile, onExpand],
  );

  useHotkeys(
    "space",
    (e) => {
      if (isOnButton(e)) return;
      e.preventDefault();
      if (stagingSelectedFile) {
        onToggleStage?.();
      }
    },
    { enabled, enableOnFormTags: false },
    [stagingSelectedFile, onToggleStage],
  );
}

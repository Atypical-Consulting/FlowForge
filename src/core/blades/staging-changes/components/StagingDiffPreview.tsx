import { useQueryClient } from "@tanstack/react-query";
import { Box, FileArchive, FileImage, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import type { FileChange } from "../../../../bindings";
import { DiffToolbar } from "../../../../extensions/diff/blades/components/DiffToolbar";
import { DiffBlade } from "../../../../extensions/diff/blades/DiffBlade";
import {
  diffQuery,
  hunksQuery,
} from "../../../../extensions/diff/blades/hooks/useDiffQuery";
import type { DiffSource } from "../../../../extensions/diff/blades/types";
import { useBladeNavigation } from "../../../hooks/useBladeNavigation";
import { bladeTypeForFile } from "../../../lib/fileTypeUtils";
import { useStagingActions } from "../hooks/useStagingActions";
import type { StagingEntry } from "../utils/listedFiles";
import { NonTextPlaceholder } from "./NonTextPlaceholder";

/** Files with a viewer of their own instead of a diff, by its blade type. */
const VIEWERS: Partial<Record<string, { icon: LucideIcon; message: string }>> =
  {
    "viewer-image": { icon: FileImage, message: "Image file" },
    "viewer-3d": { icon: Box, message: "3D model" },
    "viewer-nupkg": { icon: FileArchive, message: "NuGet package" },
  };

function sourceOf({ file, section }: StagingEntry): DiffSource {
  return {
    mode: "staging",
    filePath: file.path,
    staged: section === "staged",
  };
}

/**
 * The selected file, once its diff is there: running through the list with the
 * arrows loads nothing on the way, and never blanks the view.
 */
function useSettledSelection(
  file: FileChange | null,
  section: StagingEntry["section"] | null,
): StagingEntry | null {
  const queryClient = useQueryClient();
  const [settled, setSettled] = useState<StagingEntry | null>(null);
  const isSettled =
    settled?.file.path === file?.path && settled?.section === section;

  const hasSettled = settled !== null;

  useEffect(() => {
    if (!file || !section) return setSettled(null);
    if (isSettled) return;
    const next = { file, section };
    // Nothing on screen to keep: no reason to wait.
    if (!hasSettled) return setSettled(next);
    let cancelled = false;
    const timeout = setTimeout(async () => {
      if (!VIEWERS[bladeTypeForFile(file.path)]) {
        await Promise.all([
          queryClient.prefetchQuery(diffQuery(sourceOf(next))),
          queryClient.prefetchQuery(
            hunksQuery(file.path, section === "staged"),
          ),
        ]);
      }
      if (!cancelled) setSettled(next);
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [isSettled, hasSettled, file, section, queryClient]);

  if (!file || !section) return null;
  // Nothing on screen yet, or a newer status of the same file.
  return isSettled || !settled ? { file, section } : settled;
}

interface StagingDiffPreviewProps {
  file: FileChange | null;
  section: StagingEntry["section"] | null;
  /** The files as they are listed, to move among them */
  files: StagingEntry[];
  onNavigate: (direction: "next" | "prev") => void;
  isExpanded: boolean;
  onToggleExpand: () => void;
}

/** The diff of the selected file, beside the list or over the whole view. */
export function StagingDiffPreview({
  file,
  section,
  files,
  onNavigate,
  isExpanded,
  onToggleExpand,
}: StagingDiffPreviewProps) {
  const { openBlade } = useBladeNavigation();
  const { stageFiles, unstageFiles } = useStagingActions();
  const shown = useSettledSelection(file, section);

  if (!shown) {
    return (
      <div className="h-full flex items-center justify-center bg-ctp-mantle">
        <p className="text-ctp-overlay0 text-sm">
          Select a file to preview diff
        </p>
      </div>
    );
  }

  const { path, status } = shown.file;
  const staged = shown.section === "staged";
  const isConflicted = status === "conflicted";
  const pane = {
    filePath: path,
    staged,
    index: files.findIndex(
      (f) => f.file.path === path && f.section === shown.section,
    ),
    total: files.length,
    onNavigate,
    onToggleStage: isConflicted
      ? undefined
      : () => (staged ? unstageFiles : stageFiles)([shown.file]),
    onResolveConflict: isConflicted
      ? () => openBlade("conflict-resolution", { filePath: path })
      : undefined,
    isExpanded,
    onToggleExpand,
  };

  const viewerType = bladeTypeForFile(path);
  const viewer = VIEWERS[viewerType];
  if (viewer) {
    return (
      <div className="flex flex-col h-full">
        <DiffToolbar pane={pane} />
        <NonTextPlaceholder
          icon={viewer.icon}
          message={viewer.message}
          onOpen={() =>
            openBlade(viewerType, { filePath: path }, path.split("/").pop())
          }
        />
      </div>
    );
  }
  return <DiffBlade source={sourceOf(shown)} pane={pane} />;
}

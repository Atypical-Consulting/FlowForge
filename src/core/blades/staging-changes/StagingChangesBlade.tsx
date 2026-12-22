import { useQuery } from "@tanstack/react-query";
import {
  type FocusEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useBlade } from "@/framework/layout/bladeContext";
import { commands } from "../../../bindings";
import { SplitPaneLayout } from "../../components/layout";
import { useBladeNavigation } from "../../hooks/useBladeNavigation";
import { useUIStore as useStagingStore } from "../../stores/domain/ui-state";
import { StagingDiffPreview } from "./components/StagingDiffPreview";
import { StagingPanel } from "./components/StagingPanel";
import { useStagingActions } from "./hooks/useStagingActions";
import { useStagingKeyboard } from "./hooks/useStagingKeyboard";
import { listedFiles } from "./utils/listedFiles";

export function StagingChangesBlade() {
  const { openStagingDiff } = useBladeNavigation();
  const child = useBlade()?.child;
  const { stageFiles, unstageFiles } = useStagingActions();
  const {
    stagingSelectedFile: selectedFile,
    stagingSelectedSection: selectedSection,
    selectFile,
    stagingFilter,
    stagingConflictsOnly,
  } = useStagingStore();
  const [fileListFocused, setFileListFocused] = useState(false);
  const fileListRef = useRef<HTMLDivElement>(null);

  const handleFocus = useCallback(() => setFileListFocused(true), []);
  const handleBlur = useCallback((e: FocusEvent<HTMLDivElement>) => {
    // Only mark as unfocused if focus truly left the container
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setFileListFocused(false);
    }
  }, []);

  // Share the staging status query (same cache as StagingPanel)
  const { data: statusResult } = useQuery({
    queryKey: ["stagingStatus"],
    queryFn: () => commands.getStagingStatus(),
    refetchInterval: 2000,
  });

  // Flat list of the files on screen for navigation
  const allFiles = useMemo(() => {
    if (!statusResult || statusResult.status !== "ok") return [];
    const s = listedFiles(
      statusResult.data,
      stagingFilter,
      stagingConflictsOnly,
    );
    return [
      ...s.staged.map((f) => ({ file: f, section: "staged" as const })),
      ...s.unstaged.map((f) => ({ file: f, section: "unstaged" as const })),
      ...s.untracked.map((f) => ({ file: f, section: "untracked" as const })),
    ];
  }, [statusResult, stagingFilter, stagingConflictsOnly]);

  const currentIndex = useMemo(
    () =>
      // A partially staged file is listed twice.
      allFiles.findIndex(
        (item) =>
          item.file.path === selectedFile?.path &&
          item.section === selectedSection,
      ),
    [allFiles, selectedFile?.path, selectedSection],
  );
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex < allFiles.length - 1;

  const handleExpand = useCallback(() => {
    if (selectedFile && selectedSection) {
      openStagingDiff(selectedFile, selectedSection);
    }
  }, [selectedFile, selectedSection, openStagingDiff]);

  // With a diff open in the next blade, that blade follows the selection.
  const isDiffOpen =
    child?.type === "diff" &&
    (child.props as { source?: { mode?: string } }).source?.mode === "staging";
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a change of selection moves the diff, not a diff opened by other means
  useEffect(() => {
    if (isDiffOpen) handleExpand();
  }, [selectedFile?.path, selectedSection]);

  const handleToggleStage = () => {
    if (!selectedFile) return;
    if (selectedSection === "staged") unstageFiles([selectedFile]);
    else stageFiles([selectedFile]);
  };

  const handleNavigateFile = useCallback(
    (direction: "next" | "prev") => {
      const newIndex =
        direction === "next" ? currentIndex + 1 : currentIndex - 1;
      const entry = allFiles[newIndex];
      if (entry) {
        selectFile(entry.file, entry.section);
      }
    },
    [currentIndex, allFiles, selectFile],
  );

  useStagingKeyboard({
    allFiles,
    enabled: fileListFocused,
    onExpand: handleExpand,
    onToggleStage: handleToggleStage,
  });

  return (
    <SplitPaneLayout
      autoSaveId="staging-split"
      primaryDefaultSize={40}
      primaryMinSize={20}
      primaryMaxSize={60}
      detailMinSize={30}
      primary={
        <div
          ref={fileListRef}
          role="region"
          aria-label="Changed files"
          onFocus={handleFocus}
          onBlur={handleBlur}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a composite widget; clicking or tabbing here enables the arrow, Space and Enter shortcuts
          tabIndex={0}
          className="h-full outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ctp-blue"
        >
          <StagingPanel />
        </div>
      }
      detail={
        // The blade opened from this one takes the place of the preview.
        child ? null : (
          <div role="region" aria-label="Diff preview" className="h-full">
            <StagingDiffPreview
              file={selectedFile}
              section={selectedSection}
              onExpand={handleExpand}
              onNavigateFile={handleNavigateFile}
              hasPrev={hasPrev}
              hasNext={hasNext}
            />
          </div>
        )
      }
    />
  );
}

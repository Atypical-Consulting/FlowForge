import { useQuery } from "@tanstack/react-query";
import {
  type FocusEvent,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useHotkeys } from "react-hotkeys-hook";
import { useBlade } from "@/framework/layout/bladeContext";
import { commands } from "../../../bindings";
import { CommitFormSlotContext } from "../../components/commit/CommitFormSlot";
import { SplitPaneLayout } from "../../components/layout";
import { cn } from "../../lib/utils";
import { useUIStore as useStagingStore } from "../../stores/domain/ui-state";
import { StagingDiffPreview } from "./components/StagingDiffPreview";
import { StagingPanel } from "./components/StagingPanel";
import { useStagingActions } from "./hooks/useStagingActions";
import { useStagingKeyboard } from "./hooks/useStagingKeyboard";
import { listedFiles, type StagingEntry } from "./utils/listedFiles";

export function StagingChangesBlade() {
  const child = useBlade()?.child;
  const setCommitFormSlot = useContext(CommitFormSlotContext);
  const { stageFiles, unstageFiles } = useStagingActions();
  const {
    stagingSelectedFile: selectedFile,
    stagingSelectedSection: selectedSection,
    selectFile,
    stagingFilter,
    stagingConflictsOnly,
    stagingDiffExpanded: isExpanded,
    setStagingDiffExpanded: setExpanded,
  } = useStagingStore();
  const [fileListFocused, setFileListFocused] = useState(false);
  const fileListRef = useRef<HTMLDivElement>(null);
  const diffRef = useRef<HTMLDivElement>(null);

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
  const allFiles = useMemo((): StagingEntry[] => {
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

  // The row with the focus may have left with its file: stay in the list.
  // biome-ignore lint/correctness/useExhaustiveDependencies: allFiles is the trigger
  useEffect(() => {
    if (fileListFocused && document.activeElement === document.body)
      fileListRef.current?.focus();
  }, [allFiles, fileListFocused]);

  const toggleExpanded = () => setExpanded(!isExpanded);
  // Another blade takes the place of the diff, and so does another view.
  const isDiffShown = !child;
  useEffect(() => {
    if (!isDiffShown) setExpanded(false);
    return () => setExpanded(false);
  }, [isDiffShown, setExpanded]);

  // The list cannot be reached under the expanded diff: the focus goes with
  // what is on top, unless it is on a control of the diff already.
  const wasExpanded = useRef(isExpanded);
  useEffect(() => {
    if (wasExpanded.current === isExpanded) return;
    wasExpanded.current = isExpanded;
    const isInside = diffRef.current?.contains(document.activeElement);
    if (isExpanded && !isInside) diffRef.current?.focus();
    if (
      !isExpanded &&
      (!isInside || document.activeElement === diffRef.current)
    )
      fileListRef.current?.focus();
  }, [isExpanded]);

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

  useHotkeys(
    ["alt+up", "alt+down"],
    (e) => handleNavigateFile(e.key === "ArrowUp" ? "prev" : "next"),
    {
      enabled: isDiffShown,
      preventDefault: true,
      enableOnFormTags: true,
      enableOnContentEditable: true,
      // The diff is a text field too, a read-only one; the others keep them.
      ignoreEventWhen: (e) => {
        const target = e.target instanceof Element ? e.target : null;
        return (
          !!document.querySelector('[aria-modal="true"]') ||
          (!!target?.closest("input, textarea, select, [contenteditable]") &&
            !diffRef.current?.contains(target))
        );
      },
    },
    [handleNavigateFile],
  );

  useStagingKeyboard({
    allFiles,
    enabled: fileListFocused,
    onExpand: toggleExpanded,
    onToggleStage: handleToggleStage,
  });

  return (
    <SplitPaneLayout
      autoSaveId="staging-split"
      primaryDefaultSize={40}
      primaryMinSize={20}
      primaryMaxSize={60}
      detailMinSize={30}
      className="relative"
      primary={
        <div className="flex h-full flex-col" inert={isExpanded}>
          <div
            ref={fileListRef}
            role="region"
            aria-label="Changed files"
            onFocus={handleFocus}
            onBlur={handleBlur}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a composite widget; clicking or tabbing here enables the arrow, Space and Enter shortcuts
            tabIndex={0}
            className="min-h-0 flex-1 outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ctp-blue"
          >
            <StagingPanel />
          </div>
          <div
            ref={setCommitFormSlot}
            className="max-h-[60%] shrink-0 overflow-y-auto"
          />
        </div>
      }
      detail={
        // The blade opened from this one takes the place of the diff.
        isDiffShown ? (
          <div
            ref={diffRef}
            role="region"
            aria-label="Diff preview"
            tabIndex={-1}
            onKeyDown={(e) => {
              // For the editor, whose keys the global shortcuts leave alone.
              // It stops the ones it uses, but prevents the default of all.
              if (e.key !== "Escape" || !isExpanded) return;
              e.stopPropagation();
              setExpanded(false);
            }}
            className={cn(
              "h-full outline-none",
              // Out of the split, over all of it: the same view, only larger.
              isExpanded && "absolute inset-0 z-10",
            )}
          >
            <StagingDiffPreview
              file={selectedFile}
              section={selectedSection}
              files={allFiles}
              onNavigate={handleNavigateFile}
              isExpanded={isExpanded}
              onToggleExpand={toggleExpanded}
            />
          </div>
        ) : null
      }
    />
  );
}

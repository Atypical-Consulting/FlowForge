import type { DiffOnMount } from "@monaco-editor/react";
import type { editor } from "monaco-editor";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DiffEditor } from "@/core/components/diff/DiffEditor";
import { WholeFileDiffEditor } from "@/core/components/diff/WholeFileDiffEditor";
import { useMonacoTheme } from "@/core/hooks/useMonacoTheme";
import type { DiffContentKind } from "@/core/lib/diffContent";
import { MONACO_COMMON_OPTIONS } from "@/core/lib/monacoConfig";
import { useUIStore } from "@/core/stores/domain/ui-state";
import type { DiffHunkDetail } from "../../../../bindings";
import "@/core/lib/monacoTheme";
import type { LineSelection } from "../hooks/useLineStaging";
import {
  changedLineIds,
  findHunkForLine,
  type LineId,
  lineId,
} from "../lib/diffUtils";

/** Monaco context key: some lines are ticked for staging. */
const HAS_TICKED_LINES = "flowforge.hasTickedLines";

interface StagingDiffEditorProps {
  filePath: string;
  original: string;
  modified: string;
  /** Added/deleted files are rendered single-sided (see WholeFileDiffEditor). */
  kind: DiffContentKind;
  language: string;
  inline: boolean;
  /** Side by side even where Monaco finds the room short */
  forceSideBySide?: boolean;
  collapseUnchanged?: boolean;
  contextLines?: number;
  hunks: DiffHunkDetail[];
  staged: boolean;
  isOperationPending: boolean;
  onToggleHunk: (hunkIndex: number) => void;
  lineSelection?: LineSelection;
}

export function StagingDiffEditor({
  filePath,
  original,
  modified,
  kind,
  language,
  inline,
  forceSideBySide = false,
  collapseUnchanged,
  contextLines,
  hunks,
  staged,
  isOperationPending,
  onToggleHunk,
  lineSelection,
}: StagingDiffEditorProps) {
  // The editor that shows the "new" side and carries the hunk/line staging
  // widgets: the modified editor of the DiffEditor for two-sided diffs, or the
  // single WholeFileDiffEditor for added/deleted files.
  // State, not a ref: Monaco mounts it after our first effects have run.
  const [modifiedEditor, setModifiedEditor] =
    useState<editor.IStandaloneCodeEditor | null>(null);
  // Shows the old side, whose line numbers identify the deleted lines.
  const [originalEditor, setOriginalEditor] =
    useState<editor.IStandaloneCodeEditor | null>(null);
  const [diffEditor, setDiffEditor] = useState<Parameters<DiffOnMount>[0]>();
  const viewZoneIdsRef = useRef<string[]>([]);
  const hunkDecorationRef = useRef<editor.IEditorDecorationsCollection | null>(
    null,
  );
  const hunkButtonsRef = useRef<HTMLButtonElement[]>([]);
  const announcementRef = useRef<HTMLDivElement>(null);

  // Store callbacks in refs so ViewZone DOM nodes always have current values
  const onToggleHunkRef = useRef(onToggleHunk);
  onToggleHunkRef.current = onToggleHunk;
  const isOperationPendingRef = useRef(isOperationPending);
  isOperationPendingRef.current = isOperationPending;
  const stagedRef = useRef(staged);
  stagedRef.current = staged;
  const lineSelectionRef = useRef(lineSelection);
  lineSelectionRef.current = lineSelection;
  const hunksRef = useRef(hunks);
  hunksRef.current = hunks;

  const monacoTheme = useMonacoTheme();
  const options = useMemo(
    () => ({
      ...MONACO_COMMON_OPTIONS,
      renderSideBySide: !inline,
      originalEditable: false,
      glyphMargin: true,
      diffAlgorithm: "advanced" as const,
      diffWordWrap: "on" as const,
      renderIndicators: true,
      renderMarginRevertIcon: false,
      useInlineViewWhenSpaceIsLimited: !forceSideBySide,
      renderSideBySideInlineBreakpoint: 600,
      hideUnchangedRegions: {
        enabled: collapseUnchanged ?? true,
        contextLineCount: contextLines ?? 3,
        minimumLineCount: 3,
        revealLineCount: 20,
      },
    }),
    [inline, forceSideBySide, collapseUnchanged, contextLines],
  );

  // The set and not `lineSelection`, which is new on every render: rebuilding
  // the zones between the press and the release of a click loses that click.
  const selectedLines = lineSelection?.selectedLines;

  // Count selected lines in a specific hunk
  const selectedLinesInHunk = useCallback(
    (hunkIndex: number): number => {
      if (!selectedLines || selectedLines.size === 0) return 0;
      const hunk = hunks[hunkIndex];
      if (!hunk) return 0;
      return changedLineIds(hunk).filter((id) => selectedLines.has(id)).length;
    },
    [selectedLines, hunks],
  );

  // Build ViewZone DOM nodes and glyph margin decorations
  const updateViewZonesAndDecorations = useCallback(() => {
    if (!modifiedEditor) return;

    // The buttons are made again: the focus goes to the one in the same place.
    const focused = hunkButtonsRef.current.indexOf(
      document.activeElement as HTMLButtonElement,
    );
    hunkButtonsRef.current = [];

    // Clear existing ViewZones
    modifiedEditor.changeViewZones((accessor) => {
      for (const id of viewZoneIdsRef.current) {
        accessor.removeZone(id);
      }
      viewZoneIdsRef.current = [];

      // Create ViewZone for each hunk
      for (const hunk of hunks) {
        const domNode = document.createElement("div");
        // Monaco lays its text layer over the zones, which swallows the clicks.
        domNode.style.zIndex = "1";
        domNode.style.background = "var(--catppuccin-color-surface0)";
        domNode.style.borderBottom =
          "1px solid var(--catppuccin-color-surface1)";
        domNode.style.fontSize = "11px";
        domNode.style.fontFamily = "var(--font-mono)";

        // Monaco makes the zone itself a block.
        const row = document.createElement("div");
        row.style.display = "flex";
        row.style.alignItems = "center";
        row.style.gap = "8px";
        row.style.height = "28px";
        row.style.padding = "0 4px";
        domNode.appendChild(row);

        // Hunk header text
        const headerSpan = document.createElement("span");
        headerSpan.textContent = hunk.header;
        headerSpan.style.color = "var(--catppuccin-color-overlay1)";
        headerSpan.style.overflow = "hidden";
        headerSpan.style.textOverflow = "ellipsis";
        headerSpan.style.whiteSpace = "nowrap";
        headerSpan.style.minWidth = "0";

        // Stage/Unstage button with dynamic label
        const button = document.createElement("button");
        const isStaged = stagedRef.current;
        const selCount = selectedLinesInHunk(hunk.index);

        if (selCount > 0) {
          button.textContent = isStaged
            ? `Unstage ${selCount} line${selCount > 1 ? "s" : ""}`
            : `Stage ${selCount} line${selCount > 1 ? "s" : ""}`;
          button.setAttribute(
            "aria-label",
            `${isStaged ? "Unstage" : "Stage"} ${selCount} selected lines in hunk ${hunk.index + 1}`,
          );
        } else {
          button.textContent = isStaged ? "Unstage hunk" : "Stage hunk";
          button.setAttribute(
            "aria-label",
            `${isStaged ? "Unstage" : "Stage"} hunk containing lines ${hunk.newStart} through ${hunk.newStart + hunk.newLines - 1}`,
          );
        }

        button.style.padding = "2px 8px";
        button.style.borderRadius = "4px";
        button.style.border = "none";
        button.style.cursor = "pointer";
        button.style.fontSize = "11px";
        button.style.fontWeight = "500";
        button.style.whiteSpace = "nowrap";
        button.style.transition = "background 0.15s";
        button.style.background = "transparent";

        if (selCount > 0) {
          // Blue for line selection actions
          button.style.color = "var(--catppuccin-color-blue)";
          button.addEventListener("mouseenter", () => {
            button.style.background = "rgb(137 180 250 / 0.2)";
          });
          button.addEventListener("mouseleave", () => {
            button.style.background = "transparent";
          });
        } else if (isStaged) {
          button.style.color = "var(--catppuccin-color-peach)";
          button.addEventListener("mouseenter", () => {
            button.style.background = "rgb(250 179 135 / 0.2)";
          });
          button.addEventListener("mouseleave", () => {
            button.style.background = "transparent";
          });
        } else {
          button.style.color = "var(--catppuccin-color-green)";
          button.addEventListener("mouseenter", () => {
            button.style.background = "rgb(166 227 161 / 0.2)";
          });
          button.addEventListener("mouseleave", () => {
            button.style.background = "transparent";
          });
        }

        const hunkIndex = hunk.index;
        // Stop mousedown propagation so Monaco doesn't capture the event
        // and prevent the click from firing on the button
        button.addEventListener("mousedown", (e) => {
          e.stopPropagation();
        });
        button.addEventListener("click", () => {
          if (isOperationPendingRef.current) return;
          const ls = lineSelectionRef.current;
          if (ls?.hasSelection && selectedLinesInHunk(hunkIndex) > 0) {
            ls.stageSelectedLines();
            if (announcementRef.current) {
              const count = selectedLinesInHunk(hunkIndex);
              announcementRef.current.textContent = `${isStaged ? "Unstaged" : "Staged"} ${count} lines from hunk ${hunkIndex + 1}`;
            }
          } else {
            onToggleHunkRef.current(hunkIndex);
            if (announcementRef.current) {
              announcementRef.current.textContent = `${isStaged ? "Unstaged" : "Staged"} hunk ${hunkIndex + 1}`;
            }
          }
        });

        // The button first: a narrow view cuts the text, not the action.
        button.style.flexShrink = "0";
        row.append(button, headerSpan);
        hunkButtonsRef.current.push(button);

        const zoneId = accessor.addZone({
          afterLineNumber: Math.max(0, hunk.newStart - 1),
          heightInPx: 28,
          domNode,
        });
        viewZoneIdsRef.current.push(zoneId);
      }
    });

    // Monaco hides its zones from screen readers, and the buttons with them.
    hunkButtonsRef.current[0]
      ?.closest("[aria-hidden]")
      ?.removeAttribute("aria-hidden");

    if (focused >= 0) {
      const next = Math.min(focused, hunks.length - 1);
      // Monaco shows new zones in its next frame, too late to have the focus.
      modifiedEditor.render(true);
      hunkButtonsRef.current[next]?.focus();
      // Its zone may be out of sight, where nothing can have the focus.
      if (document.activeElement === document.body) {
        const lineNumber = hunks[next]?.newStart || 1;
        modifiedEditor.setPosition({ lineNumber, column: 1 });
        modifiedEditor.revealLineInCenterIfOutsideViewport(lineNumber);
        modifiedEditor.focus();
      }
    }

    // Update glyph margin decorations for hunk first lines
    const hunkGlyphClassName = staged
      ? "hunk-unstage-glyph"
      : "hunk-stage-glyph";

    const hunkDecorations = hunks.map((hunk) => ({
      range: {
        startLineNumber: hunk.newStart,
        startColumn: 1,
        endLineNumber: hunk.newStart,
        endColumn: 1,
      },
      options: {
        isWholeLine: true,
        glyphMarginClassName: hunkGlyphClassName,
        glyphMarginHoverMessage: {
          value: staged
            ? `Unstage hunk (lines ${hunk.newStart}-${hunk.newStart + hunk.newLines - 1})`
            : `Stage hunk (lines ${hunk.newStart}-${hunk.newStart + hunk.newLines - 1})`,
        },
      },
    }));

    if (hunkDecorationRef.current) {
      hunkDecorationRef.current.set(hunkDecorations);
    } else {
      hunkDecorationRef.current =
        modifiedEditor.createDecorationsCollection(hunkDecorations);
    }
  }, [modifiedEditor, hunks, staged, selectedLinesInHunk]);

  // Update ViewZones/decorations when hunks, staged status, or line selection changes
  useEffect(() => {
    updateViewZonesAndDecorations();
  }, [updateViewZonesAndDecorations]);

  // Checkboxes: additions beside the new file, deletions beside the old one.
  // A deleted file is shown alone, in the main editor.
  const oldSideEditor = kind === "deleted" ? modifiedEditor : originalEditor;
  useEffect(() => {
    if (!selectedLines) return;
    const collections = (["addition", "deletion"] as const).map((origin) => {
      const target = origin === "addition" ? modifiedEditor : oldSideEditor;
      const decorations = hunks
        .flatMap((hunk) => hunk.lines)
        .filter((line) => line.origin === origin)
        .map((line) => {
          const id = lineId(line) as LineId;
          const lineNumber = Number(id.slice(1));
          const isSelected = selectedLines.has(id);
          return {
            range: {
              startLineNumber: lineNumber,
              startColumn: 1,
              endLineNumber: lineNumber,
              endColumn: 1,
            },
            options: {
              isWholeLine: true,
              className: isSelected ? "line-selected-for-staging" : undefined,
              glyphMarginClassName: isSelected
                ? "line-stage-checkbox-checked"
                : "line-stage-checkbox",
              glyphMarginHoverMessage: {
                value: isSelected
                  ? "Click or press Space to deselect line"
                  : "Click or press Space to select line for staging (Shift+click for range)",
              },
            },
          };
        });
      return target?.createDecorationsCollection(decorations);
    });
    return () => {
      for (const collection of collections) collection?.clear();
    };
  }, [modifiedEditor, oldSideEditor, hunks, selectedLines]);

  // The inline view turns the old side's glyph margin off; it is where the
  // checkboxes of deleted lines go.
  useEffect(() => {
    if (!originalEditor) return;
    const showGlyphs = () => {
      if (!originalEditor.getRawOptions().glyphMargin)
        originalEditor.updateOptions({ glyphMargin: true });
    };
    showGlyphs();
    const disposable = originalEditor.onDidChangeConfiguration(showGlyphs);
    return () => disposable.dispose();
  }, [originalEditor]);

  // Coming back to a file shows it where it was left. This cleanup runs before
  // the one of the editor below, which empties it.
  useEffect(() => {
    if (!modifiedEditor) return;
    const { stagingScrollPositions, saveStagingScrollPosition } =
      useUIStore.getState();
    const scrollTop = stagingScrollPositions[filePath] ?? 0;
    modifiedEditor.setScrollTop(scrollTop);
    // Once more when the unchanged regions are folded, which moves the lines.
    const folding = diffEditor?.onDidUpdateDiff(() => {
      modifiedEditor.setScrollTop(scrollTop);
      folding?.dispose();
    });
    return () => {
      folding?.dispose();
      saveStagingScrollPosition(filePath, modifiedEditor.getScrollTop());
    };
  }, [modifiedEditor, diffEditor, filePath]);

  // Update button disabled states when operation pending changes
  useEffect(() => {
    isOperationPendingRef.current = isOperationPending;
  }, [isOperationPending]);

  // Handle glyph margin clicks (both hunk and line)
  useEffect(() => {
    const handleMouseDown =
      (sign: "+" | "-") => (e: editor.IEditorMouseEvent) => {
        // Monaco mouse target type 2 = GUTTER_GLYPH_MARGIN
        if (e.target.type !== 2) return;

        const lineNumber = e.target.position?.lineNumber;
        if (!lineNumber || isOperationPendingRef.current) return;

        const ls = lineSelectionRef.current;
        const currentHunks = hunksRef.current;
        const id: LineId = `${sign}${lineNumber}`;

        if (ls && currentHunks.some((h) => changedLineIds(h).includes(id))) {
          if (e.event.shiftKey) {
            ls.selectRange(id);
          } else {
            ls.toggleLine(id);
          }
          return;
        }

        // The hunk glyph is only drawn on the first line of the hunk
        const hunkIndex =
          sign === "+"
            ? currentHunks.findIndex((hunk) => hunk.newStart === lineNumber)
            : -1;
        if (hunkIndex >= 0) {
          onToggleHunkRef.current(hunkIndex);
          if (announcementRef.current) {
            announcementRef.current.textContent = `${stagedRef.current ? "Unstaged" : "Staged"} hunk ${hunkIndex + 1}`;
          }
        }
      };
    const disposables = [
      modifiedEditor?.onMouseDown(
        handleMouseDown(kind === "deleted" ? "-" : "+"),
      ),
      originalEditor?.onMouseDown(handleMouseDown("-")),
    ];
    return () => {
      for (const d of disposables) d?.dispose();
    };
  }, [modifiedEditor, originalEditor, kind]);

  // Space ticks the line of the cursor, or every changed line of the selection
  useEffect(() => {
    const toggle = (sign: "+" | "-") => (target: editor.ICodeEditor) => {
      const ls = lineSelectionRef.current;
      const range = target.getSelection();
      if (!ls || !range || isOperationPendingRef.current) return;
      const ids = hunksRef.current
        .flatMap(changedLineIds)
        .filter(
          (id) =>
            id[0] === sign &&
            Number(id.slice(1)) >= range.startLineNumber &&
            Number(id.slice(1)) <= range.endLineNumber,
        );
      const unticked = ids.filter((id) => !ls.selectedLines.has(id));
      for (const id of unticked.length > 0 ? unticked : ids) ls.toggleLine(id);
      if (announcementRef.current && ids.length > 0)
        announcementRef.current.textContent = `${ids.length} ${ids.length === 1 ? "line" : "lines"} ${unticked.length > 0 ? "selected" : "deselected"}`;
    };
    const action = {
      id: "staging.toggleLine",
      label: "Select Line for Staging",
      // KeyCode.Space
      keybindings: [10],
    };
    const disposables = [
      modifiedEditor?.addAction({
        ...action,
        run: toggle(kind === "deleted" ? "-" : "+"),
      }),
      originalEditor?.addAction({ ...action, run: toggle("-") }),
    ];
    return () => {
      for (const d of disposables) d?.dispose();
    };
  }, [modifiedEditor, originalEditor, kind]);

  // Register keyboard actions on the modified editor
  useEffect(() => {
    if (!modifiedEditor) return;
    const disposables: Array<{ dispose(): void }> = [];

    // ] key: next hunk
    disposables.push(
      modifiedEditor.addAction({
        id: "staging.nextHunk",
        label: "Go to Next Hunk",
        keybindings: [
          // Monaco KeyCode for ']' = 94 (US_CLOSE_SQUARE_BRACKET)
          94,
        ],
        run: () => {
          const currentHunks = hunksRef.current;
          if (currentHunks.length === 0) return;
          const cursorLine = modifiedEditor.getPosition()?.lineNumber ?? 0;
          const nextHunk = currentHunks.find((h) => h.newStart > cursorLine);
          const target = nextHunk ?? currentHunks[0];
          modifiedEditor.revealLineInCenter(target.newStart);
          modifiedEditor.setPosition({
            lineNumber: target.newStart,
            column: 1,
          });
        },
      }),
    );

    // [ key: previous hunk
    disposables.push(
      modifiedEditor.addAction({
        id: "staging.prevHunk",
        label: "Go to Previous Hunk",
        keybindings: [
          // Monaco KeyCode for '[' = 92 (US_OPEN_SQUARE_BRACKET)
          92,
        ],
        run: () => {
          const currentHunks = hunksRef.current;
          if (currentHunks.length === 0) return;
          const cursorLine = modifiedEditor.getPosition()?.lineNumber ?? 0;
          const prevHunks = currentHunks.filter((h) => h.newStart < cursorLine);
          const target =
            prevHunks.length > 0
              ? prevHunks[prevHunks.length - 1]
              : currentHunks[currentHunks.length - 1];
          modifiedEditor.revealLineInCenter(target.newStart);
          modifiedEditor.setPosition({
            lineNumber: target.newStart,
            column: 1,
          });
        },
      }),
    );

    // Ctrl+Shift+S / Cmd+Shift+S: stage selected lines or hunk at cursor
    disposables.push(
      modifiedEditor.addAction({
        id: "staging.stageSelection",
        label: "Stage Selected Lines",
        keybindings: [
          // KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.KeyS = 2048 | 1024 | 49
          2048 | 1024 | 49,
        ],
        run: () => {
          const ls = lineSelectionRef.current;
          if (ls?.hasSelection) {
            ls.stageSelectedLines();
          } else {
            // Stage hunk at cursor
            const cursorLine = modifiedEditor.getPosition()?.lineNumber ?? 0;
            const hunkIndex = findHunkForLine(hunksRef.current, cursorLine);
            if (hunkIndex >= 0) {
              onToggleHunkRef.current(hunkIndex);
            }
          }
        },
      }),
    );

    // Ctrl+Shift+U / Cmd+Shift+U: unstage selected lines or hunk at cursor
    disposables.push(
      modifiedEditor.addAction({
        id: "staging.unstageSelection",
        label: "Unstage Selected Lines",
        keybindings: [
          // KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.KeyU = 2048 | 1024 | 55
          2048 | 1024 | 55,
        ],
        run: () => {
          const ls = lineSelectionRef.current;
          if (ls?.hasSelection) {
            ls.stageSelectedLines();
          } else {
            const cursorLine = modifiedEditor.getPosition()?.lineNumber ?? 0;
            const hunkIndex = findHunkForLine(hunksRef.current, cursorLine);
            if (hunkIndex >= 0) {
              onToggleHunkRef.current(hunkIndex);
            }
          }
        },
      }),
    );

    // Escape: clear line selection. Without one, the key is for the pane.
    disposables.push(
      modifiedEditor.addAction({
        id: "staging.clearSelection",
        label: "Clear Line Selection",
        keybindings: [
          // KeyCode.Escape = 9
          9,
        ],
        precondition: HAS_TICKED_LINES,
        run: () => {
          const ls = lineSelectionRef.current;
          if (ls?.hasSelection) {
            ls.clearSelection();
          }
        },
      }),
    );

    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [modifiedEditor]);

  const hasSelection = lineSelection?.hasSelection ?? false;
  useEffect(() => {
    if (!modifiedEditor) return;
    const key = modifiedEditor.createContextKey(HAS_TICKED_LINES, hasSelection);
    return () => key.reset();
  }, [modifiedEditor, hasSelection]);

  const handleMount: DiffOnMount = (diffEditor) => {
    setDiffEditor(diffEditor);
    setModifiedEditor(diffEditor.getModifiedEditor());
    setOriginalEditor(diffEditor.getOriginalEditor());
  };

  // Options for the single-sided view of an added/deleted file: same base as
  // the DiffEditor's modified pane, keeping the glyph margin for hunk/line
  // staging controls.
  const wholeFileOptions = useMemo(
    () => ({
      ...MONACO_COMMON_OPTIONS,
      glyphMargin: true,
      wordWrap: "on" as const,
    }),
    [],
  );

  useEffect(() => {
    return () => {
      viewZoneIdsRef.current = [];
      hunkDecorationRef.current = null;
    };
  }, []);

  return (
    <div className="flex-1 min-h-0 h-full overflow-hidden relative">
      {kind === "modified" ? (
        <DiffEditor
          original={original}
          modified={modified}
          language={language}
          theme={monacoTheme}
          options={options}
          onMount={handleMount}
        />
      ) : (
        <WholeFileDiffEditor
          content={kind === "added" ? modified : original}
          kind={kind}
          language={language}
          options={wholeFileOptions}
          onMount={setModifiedEditor}
        />
      )}
      {/* Screen reader announcement for staging operations */}
      <div
        ref={announcementRef}
        aria-live="polite"
        className="sr-only"
        role="status"
      />
    </div>
  );
}

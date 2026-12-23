import { Loader2 } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { BladeContentError } from "../../../core/blades/_shared/BladeContentError";
import { getErrorMessage } from "../../../core/lib/errors";
import { DiffContent } from "./components/DiffContent";
import { DiffMarkdownPreview } from "./components/DiffMarkdownPreview";
import { DiffToolbar } from "./components/DiffToolbar";
import { useDiffPreferences } from "./hooks/useDiffPreferences";
import { useDiffQuery } from "./hooks/useDiffQuery";
import { useHunkStaging } from "./hooks/useHunkStaging";
import { useLineStaging } from "./hooks/useLineStaging";
import type { DiffSource, FilePaneControls } from "./types";

/** Under it, Monaco draws one column whatever was asked. */
const SIDE_BY_SIDE_MIN_WIDTH = 600;

interface DiffBladeProps {
  source: DiffSource;
  /** Set by the Changes blade, which shows the diff beside its list. */
  pane?: FilePaneControls;
}

export function DiffBlade({ source, pane }: DiffBladeProps) {
  const {
    viewMode,
    collapseUnchanged,
    setDiffViewMode,
    setDiffCollapseUnchanged,
  } = useDiffPreferences();
  const rootRef = useRef<HTMLDivElement>(null);
  const isNarrow = useIsNarrow(rootRef);
  // The pane can always make room, by expanding.
  const isTooNarrow = !!pane && !pane.isExpanded && isNarrow;
  const inline = viewMode === "inline" || isTooNarrow;

  const [showPreview, setShowPreview] = useState(false);
  const isMarkdown = /\.mdx?$/i.test(source.filePath);
  const isPreviewShown = showPreview && isMarkdown;

  const { data: result, isLoading, error, refetch } = useDiffQuery(source);

  const staged = source.mode === "staging" && source.staged;
  // A file in conflict is resolved, not staged piece by piece.
  const canStage =
    source.mode === "staging" && (!pane || pane.onToggleStage !== undefined);

  const {
    hunks,
    hunksError,
    toggleHunk,
    isOperationPending: isHunkStagingPending,
  } = useHunkStaging({
    filePath: source.filePath,
    staged,
    enabled: canStage,
  });

  const lineSelection = useLineStaging({
    filePath: source.filePath,
    staged,
    hunks,
  });

  const isOperationPending =
    isHunkStagingPending || lineSelection.isLineStagingPending;

  const handleToggleInline = () => {
    setDiffViewMode(inline ? "side-by-side" : "inline");
    if (isTooNarrow) pane.onToggleExpand();
  };

  const diff = result?.status === "ok" && !error ? result.data : null;
  const isText = diff !== null && !diff.isBinary;

  let content: ReactNode;
  if (isLoading) {
    content = (
      <Message>
        <Loader2 className="w-5 h-5 animate-spin text-ctp-overlay1" />
      </Message>
    );
  } else if (!diff) {
    content = (
      <BladeContentError
        message="Failed to load diff"
        detail={
          result?.status === "error"
            ? getErrorMessage(result.error)
            : error?.message
        }
        onRetry={() => refetch()}
      />
    );
  } else if (diff.isBinary) {
    content = (
      <Message>
        <p className="text-ctp-overlay1 text-sm">
          Binary file - diff not available
        </p>
      </Message>
    );
  } else if (isPreviewShown) {
    content = (
      <DiffMarkdownPreview
        content={diff.newContent}
        filePath={source.filePath}
      />
    );
  } else {
    content = (
      <DiffContent
        original={diff.oldContent}
        modified={diff.newContent}
        language={diff.language}
        inline={inline}
        forceSideBySide={pane?.isExpanded}
        collapseUnchanged={collapseUnchanged}
        stagingSource={
          canStage
            ? {
                filePath: source.filePath,
                staged,
                hunks,
                isOperationPending,
                onToggleHunk: toggleHunk,
                lineSelection,
              }
            : undefined
        }
      />
    );
  }

  return (
    <div
      ref={rootRef}
      className="flex-1 min-h-0 flex flex-col overflow-hidden h-full"
    >
      {(pane || isText) && (
        <DiffToolbar
          pane={pane}
          isStagingPending={isOperationPending}
          preview={
            isText && isMarkdown
              ? {
                  isShown: showPreview,
                  onToggle: () => setShowPreview((v) => !v),
                }
              : undefined
          }
          view={
            isText && !isPreviewShown
              ? {
                  inline,
                  onToggleInline: handleToggleInline,
                  collapseUnchanged,
                  onToggleCollapse: () =>
                    setDiffCollapseUnchanged(!collapseUnchanged),
                }
              : undefined
          }
        />
      )}
      {hunksError && isText && (
        <p
          role="alert"
          className="px-3 py-1.5 text-xs text-ctp-red bg-ctp-red/10"
        >
          Hunks and lines cannot be staged: {hunksError}
        </p>
      )}
      {content}
    </div>
  );
}

function Message({ children }: { children: ReactNode }) {
  return (
    <div className="flex-1 flex items-center justify-center bg-ctp-mantle">
      {children}
    </div>
  );
}

function useIsNarrow(ref: RefObject<HTMLElement | null>): boolean {
  const [isNarrow, setIsNarrow] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const { width } = element.getBoundingClientRect();
      setIsNarrow(width > 0 && width < SIDE_BY_SIDE_MIN_WIDTH);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return isNarrow;
}

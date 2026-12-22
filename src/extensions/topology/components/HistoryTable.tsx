// biome-ignore-all lint/a11y/useSemanticElements: a <table> can be neither virtualised nor laid out with these columns
// biome-ignore-all lint/a11y/useFocusableInteractive: the grid has the focus and points at the active row
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { GitBranch, GitCommitHorizontal, Loader2, SearchX } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { shortDate } from "@/core/lib/commitDate";
import { useContextMenuRegistry } from "@/framework/extension-system/contextMenuRegistry";
import { useOpenChildProps } from "@/framework/layout/bladeContext";
import { getNavigationActor } from "@/framework/layout/navigation/context";
import { cn } from "@/framework/lib/utils";
import { toast } from "@/framework/stores/toast";
import {
  type CommitSummary,
  commands,
  type GraphScope,
} from "../../../bindings";
import { BladeContentError } from "../../../core/blades/_shared/BladeContentError";
import { EmptyState } from "../../../core/components/ui/EmptyState";
import { useBladeNavigation } from "../../../core/hooks/useBladeNavigation";
import { useCommitGraph } from "../../../core/hooks/useCommitGraph";
import { useMinute } from "../../../core/hooks/useMinute";
import { classifyBranch } from "../../../core/lib/branchClassifier";
import { getErrorMessage } from "../../../core/lib/errors";
import { useGitOpsStore } from "../../../core/stores/domain/git-ops";
import { usePreferencesStore } from "../../../core/stores/domain/preferences";
import type { HistoryColumn } from "../../../core/stores/domain/preferences/settings.slice";
import { CreateBranchDialog } from "../../branches/components/CreateBranchDialog";
import { AuthorFilter } from "../../commits/components/AuthorFilter";
import { CommitSearch } from "../../commits/components/CommitSearch";
import { useInsightsStore } from "../../git-insights/insightsStore";
import { stashActions } from "../../stash/stashActions";
import { CreateTagDialog } from "../../tags/components/CreateTagDialog";
import {
  type ColumnWidths,
  fitColumns,
  GRAPH_PADDING,
  graphContentWidth,
  gridTemplate,
  LANE_WIDTH,
  MIN_SUBJECT,
  MIN_WIDTH,
  ROW_HEIGHT,
  usualLaneCount,
} from "../lib/columns";
import {
  DEVELOP_COLOR,
  type GraphLayout,
  layoutGraph,
  MAIN_COLOR,
} from "../lib/graphLayout";
import { labelsByCommit, type RefLabel } from "../lib/refLabels";
import { switchToBranch } from "../lib/switchToBranch";
import { ColumnResizer } from "./ColumnResizer";
import { CommitRow, commitRowId, rowClass } from "./CommitRow";
import { GraphCell } from "./GraphCell";

const HEADER_HEIGHT = 26;
/** Rows drawn beyond each edge, so that a fast scroll shows no gap. */
const OVERSCAN = 12;
/** The next page is asked for this many rows before the last one. */
const LOAD_AHEAD = 200;
const SEARCH_LIMIT = 1000;
/** While holding an arrow key, open only the commit it stops at. */
const FOLLOW_DELAY = 150;

const UNCOMMITTED = "uncommitted";
const NO_COMMITS: CommitSummary[] = [];
const NO_LAYOUT: GraphLayout = { rows: [], colors: [], columnCount: 1 };

const HEADERS: [HistoryColumn, string][] = [
  ["author", "Author"],
  ["date", "Date"],
  ["hash", "Commit"],
];

/** The sidebar, which tells why one of them failed, may be out of sight. */
function stashMenu(oid: string) {
  const { apply, pop, drop } = stashActions(oid);
  const run = (action: () => Promise<boolean>) => async () => {
    if (await action()) return;
    const { stashError } = useGitOpsStore.getState();
    if (stashError) toast.error(stashError);
  };
  return { apply: run(apply), pop: run(pop), drop: run(drop) };
}

const showChanges = () =>
  getNavigationActor().send({ type: "SWITCH_WORKFLOW", workflow: "staging" });

/** The history of the repository: one commit per row, beside their graph. */
export function HistoryTable({ showGraph = true }: { showGraph?: boolean }) {
  const { scope, columnWidths } = usePreferencesStore(
    (s) => s.settingsData.history,
  );
  const updateSetting = usePreferencesStore((s) => s.updateSetting);
  useCommitGraph(scope);
  useMinute();

  const loaded = useGitOpsStore((s) => s.graphCommits);
  const heads = useGitOpsStore((s) => s.graphHeads);
  const isLoading = useGitOpsStore((s) => s.topologyIsLoading);
  const loadError = useGitOpsStore((s) => s.topologyError);
  const moreFailed = useGitOpsStore((s) => s.topologyMoreFailed);
  const loadMore = useGitOpsStore((s) => s.loadMore);
  const selectedOid = useGitOpsStore((s) => s.topologySelectedCommit);
  const selectCommit = useGitOpsStore((s) => s.selectCommit);
  const isDirty = useGitOpsStore((s) => !!s.repoStatus?.isDirty);
  const gitflow = useGitOpsStore((s) => s.gitflowStatus?.context.config);

  // ── Search and author filter ──

  const [query, setQuery] = useState("");
  const [author, setAuthor] = useState("");
  const contributor = useInsightsStore((s) => s.selectedContributor);
  // Start from the contributor selected in the insights dashboard (an email).
  useEffect(() => {
    if (contributor) setAuthor(contributor);
  }, [contributor]);
  const changeAuthor = useCallback((value: string) => {
    setAuthor(value);
    useInsightsStore.getState().selectContributor(null);
  }, []);

  const isFiltered = !!query.trim() || !!author;
  const search = useQuery({
    queryKey: ["commitSearch", query, author, scope],
    queryFn: async () => {
      const result = await commands.searchCommits(
        query,
        author || null,
        scope,
        SEARCH_LIMIT,
      );
      if (result.status === "ok") return result.data;
      throw new Error(getErrorMessage(result.error));
    },
    enabled: isFiltered,
    placeholderData: keepPreviousData,
  });

  const commits = isFiltered ? (search.data ?? NO_COMMITS) : loaded;
  const error = isFiltered ? search.error?.message : loadError;
  const isFirstLoad = isFiltered ? search.isLoading : !heads && !loadError;
  /** Rows before the first commit. */
  const lead = isDirty && !isFiltered ? 1 : 0;
  const rowCount = commits.length + lead;

  // ── Graph ──

  const labels = useMemo(
    () => (heads ? labelsByCommit(heads) : new Map<string, RefLabel[]>()),
    [heads],
  );
  const layout = useMemo(() => {
    if (!showGraph || !heads) return NO_LAYOUT;
    const colorOf = (oid: string) => {
      const types = labels
        .get(oid)
        ?.filter((l) => l.kind === "branch" || l.kind === "remote")
        .map((l) => classifyBranch(l.name, gitflow));
      if (types?.includes("main")) return MAIN_COLOR;
      return types?.includes("develop") ? DEVELOP_COLOR : undefined;
    };
    return layoutGraph(loaded, {
      trunk: heads.trunk,
      uncommittedOn: isDirty ? heads.head : null,
      stashes: new Set(
        heads.refs.filter((r) => r.kind === "stash").map((r) => r.oid),
      ),
      colorOf,
    });
  }, [showGraph, heads, loaded, labels, isDirty, gitflow]);
  // Between the matches of a search are commits that are not shown: links
  // drawn from one to the next would be false.
  const hasGraph = showGraph && !isFiltered;

  // ── Geometry ──

  const gridRef = useRef<HTMLDivElement>(null);
  const panRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 800, height: 600 });
  const [firstVisible, setFirstVisible] = useState(0);
  /** Where it is scrolled to, which only counts while it is shown. */
  const position = useRef({ top: 0, left: 0, isShown: false });
  const scrollTo = useCallback((top: number) => {
    position.current.top = Math.max(0, top);
    setFirstVisible(Math.floor(position.current.top / ROW_HEIGHT));
    if (gridRef.current) gridRef.current.scrollTop = position.current.top;
  }, []);
  const [graphScrollX, setGraphScrollX] = useState(0);
  const [preview, setPreview] = useState<ColumnWidths>({});
  const isReady = !error && !isFirstLoad && rowCount > 0;

  // biome-ignore lint/correctness/useExhaustiveDependencies: the grid is only there when ready
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const measure = () => {
      const isShown = grid.clientWidth > 0 && grid.clientHeight > 0;
      if (isShown) {
        setSize({ width: grid.clientWidth, height: grid.clientHeight });
        // Behind the blade it opened it has no size, and some browsers then
        // forget how far it was scrolled.
        if (!position.current.isShown) {
          grid.scrollTop = position.current.top;
          if (panRef.current) panRef.current.scrollLeft = position.current.left;
        }
      }
      position.current.isShown = isShown;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [isReady]);

  const laneCount = useMemo(() => usualLaneCount(layout.rows), [layout]);
  const widths = fitColumns(size.width, hasGraph ? laneCount : null, {
    ...columnWidths,
    ...preview,
  });
  const graphWidth = widths.graph ?? 0;
  const subjectWidth =
    size.width -
    graphWidth -
    (widths.author ?? 0) -
    (widths.date ?? 0) -
    (widths.hash ?? 0);
  const maxLabels = subjectWidth < 400 ? 1 : subjectWidth < 700 ? 2 : 3;
  const visibleRows = Math.ceil(size.height / ROW_HEIGHT);
  const start = Math.max(0, firstVisible - OVERSCAN);
  const end = Math.min(rowCount, firstVisible + visibleRows + OVERSCAN);
  // Rows keep their identity, and are not drawn again, while only scrolling.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the widths, not the object
  const stableWidths = useMemo(() => widths, [gridTemplate(widths), hasGraph]);

  const resize = (column: HistoryColumn, width: number | null) => {
    const { [column]: _, ...others } = columnWidths;
    updateSetting(
      "history",
      "columnWidths",
      width === null ? others : { ...others, [column]: width },
    );
  };

  // ── Loading the rest, and staying in place ──

  const hasMore = !isFiltered && !!heads && loaded.length < heads.total;
  const needsMore =
    hasMore && !isLoading && !moreFailed && end + LOAD_AHEAD > rowCount;
  useEffect(() => {
    if (needsMore) void loadMore();
  }, [needsMore, loadMore]);

  // New commits appear above: keep the row that was first in view there, unless
  // that was the top of the history, where the newest belong.
  const shown = useRef({ commits, lead });
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = { commits, lead };
    if (before.commits === commits && before.lead === lead) return;
    const top = Math.floor(position.current.top / ROW_HEIGHT);
    const anchor = before.commits[top - before.lead];
    if (top === 0 || !anchor) return;
    const now = commits.findIndex((c) => c.oid === anchor.oid);
    if (now >= 0 && now + lead !== top)
      scrollTo(position.current.top + (now + lead - top) * ROW_HEIGHT);
  }, [commits, lead, scrollTo]);

  // Other rows altogether: start from the first.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run when they change
  useLayoutEffect(() => {
    scrollTo(0);
  }, [query, author, scope]);

  // ── Selection ──

  const { openBlade } = useBladeNavigation();
  const openOid = useOpenChildProps("commit-details")?.oid as
    | string
    | undefined;
  const [isOnUncommitted, setIsOnUncommitted] = useState(false);
  useEffect(() => {
    if (openOid) selectCommit(openOid);
  }, [openOid, selectCommit]);

  const selectedIndex = useMemo(() => {
    if (!selectedOid) return isOnUncommitted && lead ? 0 : -1;
    const at = commits.findIndex((c) => c.oid === selectedOid);
    return at < 0 ? -1 : at + lead;
  }, [commits, lead, selectedOid, isOnUncommitted]);
  const selectedGraphRow = hasGraph
    ? layout.rows[selectedIndex - lead]
    : undefined;

  const reveal = (index: number) => {
    const grid = gridRef.current;
    if (!grid) return;
    const top = index * ROW_HEIGHT;
    const room = grid.clientHeight - HEADER_HEIGHT - ROW_HEIGHT;
    if (top < grid.scrollTop) scrollTo(top);
    else if (top > grid.scrollTop + room) scrollTo(top - room);
    const row = hasGraph && layout.rows[index - lead];
    const pan = panRef.current;
    if (!row || !pan) return;
    const x = row.column * LANE_WIDTH;
    if (x < pan.scrollLeft) pan.scrollLeft = x;
    else if (x + 2 * GRAPH_PADDING > pan.scrollLeft + graphWidth)
      pan.scrollLeft = x + 2 * GRAPH_PADDING - graphWidth;
  };

  // Back from another view: the selection is where it was left.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when shown
  useLayoutEffect(() => {
    if (isReady && selectedIndex >= visibleRows)
      scrollTo((selectedIndex - Math.floor(visibleRows / 2)) * ROW_HEIGHT);
  }, [isReady]);

  const followTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(followTimer.current), []);

  const open = (index: number) => {
    clearTimeout(followTimer.current);
    if (index < lead) {
      showChanges();
      return;
    }
    const { oid } = commits[index - lead];
    if (oid !== openOid) openBlade("commit-details", { oid });
  };
  const select = (index: number) => {
    setIsOnUncommitted(index < lead);
    selectCommit(index < lead ? null : commits[index - lead].oid);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Enter") {
      if (selectedIndex < 0) return;
      e.preventDefault();
      e.stopPropagation();
      open(selectedIndex);
      return;
    }
    const page = Math.max(1, visibleRows - 2);
    const next = {
      ArrowDown: selectedIndex + 1,
      ArrowUp: selectedIndex - 1,
      PageDown: selectedIndex + page,
      PageUp: selectedIndex - page,
      Home: 0,
      End: rowCount - 1,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const index = Math.max(0, Math.min(next, rowCount - 1));
    select(index);
    reveal(index);
    // The open details follow, as they do for a click.
    clearTimeout(followTimer.current);
    if (openOid && index >= lead)
      followTimer.current = setTimeout(() => open(index), FOLLOW_DELAY);
  };

  // ── Mouse and menu ──

  const rowAt = (target: EventTarget): number => {
    const element = target as Element;
    if (element.closest("button")) return -1; // "+N"
    const row = element.closest<HTMLElement>("[data-index]");
    return row ? Number(row.dataset.index) : -1;
  };

  const pressed = useRef<{ oid?: string; y: number }>({ y: 0 });

  const [dialog, setDialog] = useState<{
    kind: "branch" | "tag";
    target: CommitSummary;
  } | null>(null);

  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as Element;
    // From the keyboard, it is for the selected row.
    const isKeyboard = target === e.currentTarget;
    const index = isKeyboard ? selectedIndex : rowAt(target);
    if (index < 0 && !isKeyboard) return;
    e.preventDefault();
    if (index < lead) return;
    const commit = commits[index - lead];
    select(index);
    const rowBox = document
      .getElementById(commitRowId(commit.oid))
      ?.getBoundingClientRect();
    const refs = labels.get(commit.oid) ?? [];
    const at =
      isKeyboard && rowBox
        ? { x: rowBox.left + graphWidth, y: rowBox.bottom }
        : { x: e.clientX, y: e.clientY };
    const { showMenu } = useContextMenuRegistry.getState();
    if (refs.some((l) => l.kind === "stash")) {
      showMenu(at, "stash-list", {
        location: "stash-list",
        actions: stashMenu(commit.oid),
      });
      return;
    }
    const pill = target.closest<HTMLElement>("[data-ref]")?.dataset;
    // The branch under the pointer, or the first that is not checked out.
    const branch = refs.find((l) =>
      pill
        ? l.name === pill.ref && l.kind === pill.refKind
        : !l.isCurrent && (l.kind === "branch" || l.kind === "remote"),
    );
    const isBranch = branch?.kind === "branch" || branch?.kind === "remote";
    showMenu(at, "commit-list", {
      location: "commit-list",
      commitOid: commit.oid,
      branchName: isBranch ? branch.name : undefined,
      isHead: branch?.isCurrent,
      actions: {
        open: () => open(index),
        checkout: isBranch
          ? () => switchToBranch(branch.name, branch.kind === "remote")
          : undefined,
        createBranch: () => setDialog({ kind: "branch", target: commit }),
        createTag: () => setDialog({ kind: "tag", target: commit }),
      },
    });
  };

  // ── Rendering ──

  const resizer = (column: HistoryColumn, title: string) => (
    <ColumnResizer
      title={title}
      width={widths[column] ?? 0}
      min={MIN_WIDTH[column]}
      max={
        column === "graph"
          ? Math.round(size.width / 2)
          : (widths[column] ?? 0) + Math.max(0, subjectWidth - MIN_SUBJECT)
      }
      side={column === "graph" ? "right" : "left"}
      onPreview={(width) =>
        setPreview(width === null ? {} : { [column]: width })
      }
      onResize={(width) => resize(column, width)}
    />
  );

  return (
    <div className="@container flex h-full flex-col bg-ctp-base">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-ctp-surface0 bg-ctp-crust px-2 py-1.5">
        <CommitSearch
          value={query}
          onChange={setQuery}
          className="basis-full @lg:flex-1 @lg:basis-0"
        />
        <AuthorFilter
          commits={loaded}
          value={author}
          onChange={changeAuthor}
          className="min-w-0 flex-1 @lg:max-w-52 @lg:flex-initial"
        />
        <div className="relative flex min-w-0 shrink-0 items-center gap-1.5">
          <GitBranch
            aria-hidden="true"
            className="size-3.5 shrink-0 text-ctp-overlay0"
          />
          <select
            aria-label="Commits to show"
            value={scope}
            onChange={(e) =>
              updateSetting("history", "scope", e.target.value as GraphScope)
            }
            className="h-8.5 cursor-pointer rounded border border-ctp-surface1 bg-ctp-surface0 px-2 text-sm text-ctp-text focus:border-ctp-blue focus:outline-none focus:ring-1 focus:ring-ctp-blue"
          >
            <option value="all">All branches</option>
            <option value="head">Current branch</option>
          </select>
        </div>
        <span
          role="status"
          className={cn(
            "text-xs text-ctp-subtext0",
            (!isFiltered || !search.data) && "sr-only",
          )}
        >
          {isFiltered && search.data ? describeMatches(search.data.length) : ""}
        </span>
      </div>

      {error ? (
        <div role="alert" className="min-h-0 flex-1">
          <BladeContentError
            message="Failed to load history"
            detail={error}
            onRetry={() =>
              void (isFiltered
                ? search.refetch()
                : useGitOpsStore.getState().loadGraph(scope))
            }
          />
        </div>
      ) : isFirstLoad ? (
        <div className="m-auto" role="status" aria-label="Loading the history">
          <Loader2 className="size-6 animate-spin text-ctp-overlay0" />
        </div>
      ) : commits.length === 0 ? (
        isFiltered ? (
          <EmptyState
            className="m-auto"
            icon={<SearchX className="size-full" />}
            title="No matching commits"
            description="Try a different search term, author or branch filter."
          />
        ) : (
          <EmptyState
            className="m-auto"
            icon={<GitCommitHorizontal className="size-full" />}
            title="No commits yet"
            description="Make your first commit and it will appear here."
            action={{ label: "Go to Changes", onClick: showChanges }}
          />
        )
      ) : (
        <div
          ref={gridRef}
          role="grid"
          aria-label="Commits"
          aria-rowcount={
            1 + lead + (isFiltered ? commits.length : (heads?.total ?? 0))
          }
          aria-activedescendant={
            // Scrolled out of view, the row is not there to point at
            selectedIndex < start || selectedIndex >= end
              ? undefined
              : selectedIndex < lead
                ? UNCOMMITTED
                : commitRowId(commits[selectedIndex - lead].oid)
          }
          tabIndex={0}
          className={cn(
            "group/history min-h-0 flex-1 overflow-y-auto overflow-x-hidden outline-none",
            selectedIndex < 0 &&
              "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ctp-blue",
          )}
          style={{ "--history-columns": gridTemplate(widths) } as CSSProperties}
          onScroll={(e) => {
            // The graph scrolls sideways in its header, and bubbles here
            if (e.target !== e.currentTarget || !position.current.isShown)
              return;
            const top = e.currentTarget.scrollTop;
            position.current.top = top;
            setFirstVisible(Math.floor(top / ROW_HEIGHT));
          }}
          onWheel={(e) => {
            if (
              Math.abs(e.deltaX) > Math.abs(e.deltaY) &&
              panRef.current &&
              (e.target as Element).closest("[data-graph]")
            )
              panRef.current.scrollLeft += e.deltaX;
          }}
          onKeyDown={onKeyDown}
          onMouseDown={(e) => {
            const at = rowAt(e.target) - lead;
            pressed.current = { oid: commits[at]?.oid, y: e.clientY };
          }}
          onClick={(e) => {
            let index = rowAt(e.target);
            // A new commit may push the rows down before the button is
            // released, and the click then lands on what holds the rows.
            const { oid, y } = pressed.current;
            if (index < 0 && oid && Math.abs(e.clientY - y) < 5)
              index = commits.findIndex((c) => c.oid === oid) + lead;
            if (index < 0) return;
            select(index);
            open(index);
          }}
          onContextMenu={onContextMenu}
        >
          <div
            role="row"
            aria-rowindex={1}
            className="sticky top-0 z-10 grid grid-cols-(--history-columns) border-b border-ctp-surface0 bg-ctp-mantle text-[11px] font-medium text-ctp-subtext0"
            style={{ height: HEADER_HEIGHT }}
          >
            {hasGraph && (
              <Header title="Graph">
                <div
                  ref={panRef}
                  className="h-full overflow-x-auto overflow-y-hidden"
                  onScroll={(e) => {
                    if (!position.current.isShown) return;
                    position.current.left = e.currentTarget.scrollLeft;
                    setGraphScrollX(position.current.left);
                  }}
                >
                  <div
                    className="flex h-full items-center"
                    style={{ width: graphContentWidth(layout.columnCount) }}
                  >
                    <span className="sticky left-0 px-2">
                      {graphWidth >= 50 ? (
                        "Graph"
                      ) : (
                        <span className="sr-only">Graph</span>
                      )}
                    </span>
                  </div>
                </div>
                {resizer("graph", "Graph")}
              </Header>
            )}
            <Header title="Subject">
              <span className="px-2">Subject</span>
            </Header>
            {HEADERS.map(
              ([column, title]) =>
                widths[column] !== undefined && (
                  <Header key={column} title={title}>
                    <span className="px-2">{title}</span>
                    {resizer(column, title)}
                  </Header>
                ),
            )}
          </div>

          <div
            role="rowgroup"
            className="relative"
            style={{ height: rowCount * ROW_HEIGHT }}
          >
            <div
              role="presentation"
              className="absolute inset-x-0 top-0"
              style={{ transform: `translateY(${start * ROW_HEIGHT}px)` }}
            >
              {start < lead && (
                <div
                  role="row"
                  id={UNCOMMITTED}
                  data-index={0}
                  aria-rowindex={2}
                  aria-selected={selectedIndex === 0}
                  title="Open the changes"
                  className={rowClass(selectedIndex === 0)}
                >
                  {hasGraph && (
                    <div role="gridcell" data-graph className="overflow-hidden">
                      <GraphCell
                        row={null}
                        colors={layout.colors}
                        width={graphWidth}
                        scrollX={graphScrollX}
                      />
                    </div>
                  )}
                  <div
                    role="gridcell"
                    className="truncate px-1.5 italic text-ctp-subtext1"
                  >
                    Uncommitted changes
                  </div>
                </div>
              )}
              {commits
                .slice(Math.max(start - lead, 0), Math.max(end - lead, 0))
                .map((commit, i) => {
                  const at = Math.max(start - lead, 0) + i;
                  return (
                    <CommitRow
                      key={commit.oid}
                      commit={commit}
                      date={shortDate(commit.timestampMs)}
                      index={at + lead}
                      graphRow={hasGraph ? layout.rows[at] : undefined}
                      graphColors={layout.colors}
                      graphScrollX={graphScrollX}
                      activeLine={selectedGraphRow?.line}
                      widths={stableWidths}
                      labels={labels.get(commit.oid)}
                      maxLabels={maxLabels}
                      isHead={commit.oid === heads?.head}
                      isSelected={at + lead === selectedIndex}
                      isOpen={commit.oid === openOid}
                    />
                  );
                })}
            </div>
          </div>
          {hasMore && (
            <div className="flex h-7 items-center justify-center text-xs text-ctp-subtext0">
              {moreFailed ? (
                <button
                  type="button"
                  onClick={() => void loadMore()}
                  className="underline hover:text-ctp-text"
                >
                  Load more commits
                </button>
              ) : (
                <Loader2
                  aria-label="Loading more commits"
                  className="size-4 animate-spin"
                />
              )}
            </div>
          )}
        </div>
      )}

      {dialog?.kind === "branch" && (
        <CreateBranchDialog
          target={dialog.target}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "tag" && (
        <CreateTagDialog
          target={dialog.target}
          onClose={() => setDialog(null)}
          onCreated={() => void useGitOpsStore.getState().loadTags()}
        />
      )}
    </div>
  );
}

function Header({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div
      role="columnheader"
      aria-label={title} // without that of its resizer
      className="relative flex min-w-0 items-center [&>div:first-child]:w-full"
    >
      {children}
    </div>
  );
}

function describeMatches(count: number): string {
  if (count >= SEARCH_LIMIT)
    return `First ${SEARCH_LIMIT.toLocaleString()} matches`;
  return count === 1 ? "1 match" : `${count.toLocaleString()} matches`;
}

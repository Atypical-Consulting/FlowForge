import { ChevronDown, Circle, GitBranch } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { cn } from "@/framework/lib/utils";
import type { BranchInfo } from "../../../bindings";
import {
  chunksOf,
  LazyRows,
  ROWS_PER_CHUNK,
} from "../../../core/blades/_shared/LazyRows";
import {
  selectCurrentBranchName,
  useGitOpsStore as useBranchStore,
  useGitOpsStore as useRepositoryStore,
} from "../../../core/stores/domain/git-ops";
import { usePreferencesStore as useNavigationStore } from "../../../core/stores/domain/preferences";
import { BranchSwitcherItem } from "./BranchSwitcherItem";
import { SwitcherSearch } from "./SwitcherSearch";

const ROW_HEIGHT = 36;

const slideDown = {
  hidden: { opacity: 0, y: -8 },
  show: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.15, ease: "easeOut" as const },
  },
  exit: {
    opacity: 0,
    y: -8,
    transition: { duration: 0.1, ease: "easeIn" as const },
  },
};

interface BranchSwitcherProps {
  onSelectBranch: (name: string, isRemote: boolean) => void;
}

export function BranchSwitcher({ onSelectBranch }: BranchSwitcherProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [searchQuery, setSearchQuery] = useState("");
  const [includeRemote, setIncludeRemote] = useState(false);

  const status = useRepositoryStore((s) => s.repoStatus);
  const { branchAllList: allBranches, loadAllBranches } = useBranchStore();
  const {
    navBranchDropdownOpen: isOpen,
    toggleNavBranchDropdown: toggleBranchDropdown,
    closeNavPanels: closePanels,
    getNavRecentBranches: getRecentBranches,
  } = useNavigationStore();

  // Live current branch: HEAD of the loaded branch list, falling back to the
  // repository status (same source as the sidebar branch list).
  const currentBranch = useBranchStore(selectCurrentBranchName);
  const isDirty = status?.isDirty ?? false;
  const repoPath = status?.repoPath ?? "";

  // Load branches when panel opens — always include remote to avoid
  // clobbering the shared allBranches state used by the branch panel
  useEffect(() => {
    if (isOpen) {
      loadAllBranches(true);
      setSearchQuery("");
      setHighlightedIndex(-1);
      searchRef.current?.focus();
    }
  }, [isOpen, loadAllBranches]);

  // Recent branches (only those that still exist in allBranches)
  const recentBranches: BranchInfo[] = useMemo(() => {
    if (searchQuery) return [];
    const recentNames = getRecentBranches(repoPath);
    const branchMap = new Map(allBranches.map((b) => [b.name, b]));
    return recentNames
      .filter((name) => name !== currentBranch && branchMap.has(name))
      .map((name) => branchMap.get(name)!)
      .slice(0, 3);
  }, [searchQuery, getRecentBranches, repoPath, allBranches, currentBranch]);

  // Filtered branches — apply remote toggle and search locally
  const filteredBranches: BranchInfo[] = useMemo(() => {
    let result = allBranches;
    if (!includeRemote) {
      result = result.filter((b) => !b.isRemote);
    }
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      result = result.filter((b) => b.name.toLowerCase().includes(q));
    }
    return result;
  }, [allBranches, includeRemote, searchQuery]);

  // Combined flat list for keyboard navigation
  const allItems = useMemo(
    () => [...recentBranches, ...filteredBranches],
    [recentBranches, filteredBranches],
  );

  // Click-outside dismissal — use "click" (not "mousedown") so React
  // has time to reconcile the DOM before we check `contains`.
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        closePanels();
      }
    };
    document.addEventListener("click", handleClickOutside);
    return () => document.removeEventListener("click", handleClickOutside);
  }, [isOpen, closePanels]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (!isOpen) {
        if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          toggleBranchDropdown();
        }
        return;
      }

      switch (e.key) {
        case "Escape":
          e.preventDefault();
          // Or the global shortcut closes the blade beneath as well.
          e.stopPropagation();
          closePanels();
          triggerRef.current?.focus();
          break;
        case "ArrowDown":
          e.preventDefault();
          setHighlightedIndex((i) => Math.min(i + 1, allItems.length - 1));
          break;
        case "ArrowUp":
          e.preventDefault();
          setHighlightedIndex((i) => Math.max(i - 1, 0));
          break;
        case "Enter":
          // A focused button (remote toggle, clear, trigger) handles its own.
          if ((e.target as HTMLElement).closest("button")) return;
          e.preventDefault();
          if (highlightedIndex >= 0 && allItems[highlightedIndex]) {
            const item = allItems[highlightedIndex];
            onSelectBranch(item.name, item.isRemote);
            closePanels();
          }
          break;
      }
    },
    [
      isOpen,
      allItems,
      highlightedIndex,
      toggleBranchDropdown,
      closePanels,
      onSelectBranch,
    ],
  );

  const handleSelectBranch = useCallback(
    (branch: BranchInfo) => {
      onSelectBranch(branch.name, branch.isRemote);
      closePanels();
    },
    [onSelectBranch, closePanels],
  );

  const handleSearch = useCallback((query: string) => {
    setSearchQuery(query);
    // The old index points at another branch (or none) in the new list.
    setHighlightedIndex(query ? 0 : -1);
  }, []);

  const handleToggleRemote = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setIncludeRemote((prev) => !prev);
    setHighlightedIndex(-1);
  }, []);

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={toggleBranchDropdown}
        onKeyDown={handleKeyDown}
        className={cn(
          "group flex max-w-full items-center gap-2 px-2 py-1.5 rounded-md transition-colors",
          "hover:bg-ctp-surface0",
          isOpen && "bg-ctp-surface0",
        )}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        aria-label={`Branch: ${currentBranch}`}
      >
        <GitBranch className="w-4 h-4 shrink-0 text-ctp-subtext0" />
        <span
          className="text-sm text-ctp-subtext1 font-mono font-medium truncate"
          title={currentBranch || undefined}
        >
          {currentBranch || "No branch"}
        </span>
        {isDirty && (
          <span
            role="img"
            className="shrink-0"
            title="Uncommitted changes"
            aria-label="Uncommitted changes"
          >
            <Circle className="w-2 h-2 fill-ctp-yellow text-ctp-yellow motion-safe:animate-dirty-pulse" />
          </span>
        )}
        <ChevronDown
          className={cn(
            "w-3.5 h-3.5 shrink-0 text-ctp-subtext0 transition-transform",
            isOpen && "rotate-180",
          )}
        />
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            variants={slideDown}
            initial="hidden"
            animate="show"
            exit="exit"
            className="absolute top-full left-0 z-40 mt-1 w-full min-w-[320px] max-w-100 bg-ctp-mantle border border-ctp-surface0 rounded-lg shadow-lg"
            onKeyDown={handleKeyDown}
          >
            <SwitcherSearch
              value={searchQuery}
              onChange={handleSearch}
              inputRef={searchRef}
              listId={listId}
              activeId={
                highlightedIndex >= 0
                  ? `${listId}-${highlightedIndex}`
                  : undefined
              }
            />

            {/* Remote toggle */}
            <div className="flex items-center justify-between px-3 py-1.5 border-b border-ctp-surface0">
              <span className="text-xs text-ctp-overlay0">
                Show remote branches
              </span>
              <button
                type="button"
                onClick={handleToggleRemote}
                className={cn(
                  "w-9 h-5 rounded-full transition-colors relative shrink-0",
                  includeRemote ? "bg-ctp-blue" : "bg-ctp-surface1",
                )}
                role="switch"
                aria-checked={includeRemote}
                aria-label="Toggle remote branches"
              >
                <span
                  className={cn(
                    "absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-ctp-text transition-transform",
                    includeRemote ? "translate-x-4" : "translate-x-0",
                  )}
                />
              </button>
            </div>

            <div
              id={listId}
              role="listbox"
              aria-label="Branch list"
              className="max-h-95 overflow-y-auto p-1"
            >
              {/* Recent branches section */}
              {recentBranches.length > 0 && (
                <div>
                  <div className="px-3 py-1.5 text-xs font-semibold text-ctp-overlay0 uppercase tracking-wider">
                    Recent
                  </div>
                  {recentBranches.map((branch, idx) => (
                    <BranchSwitcherItem
                      key={`recent-${branch.name}`}
                      id={`${listId}-${idx}`}
                      branch={branch}
                      isCurrent={branch.name === currentBranch}
                      isHighlighted={highlightedIndex === idx}
                      onSelect={() => handleSelectBranch(branch)}
                    />
                  ))}
                  <div className="mx-2 my-1 border-t border-ctp-surface0" />
                </div>
              )}

              {/* Full branch list */}
              <div className="px-3 py-1.5 text-xs font-semibold text-ctp-overlay0 uppercase tracking-wider">
                {includeRemote ? "All branches" : "Local branches"}
              </div>
              {chunksOf(filteredBranches).map((chunk, i) => {
                const start = recentBranches.length + i * ROWS_PER_CHUNK;
                return (
                  <LazyRows
                    key={start}
                    height={chunk.length * ROW_HEIGHT}
                    isNeeded={
                      highlightedIndex >= start &&
                      highlightedIndex < start + ROWS_PER_CHUNK
                    }
                  >
                    {() =>
                      chunk.map((branch, idx) => (
                        <BranchSwitcherItem
                          key={branch.name}
                          id={`${listId}-${start + idx}`}
                          branch={branch}
                          isCurrent={branch.name === currentBranch}
                          isHighlighted={highlightedIndex === start + idx}
                          onSelect={() => handleSelectBranch(branch)}
                        />
                      ))
                    }
                  </LazyRows>
                );
              })}

              {/* No results */}
              {filteredBranches.length === 0 && (
                <div className="px-3 py-4 text-center text-sm text-ctp-overlay0">
                  {searchQuery
                    ? `No branches match “${searchQuery}”`
                    : "No branches yet"}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

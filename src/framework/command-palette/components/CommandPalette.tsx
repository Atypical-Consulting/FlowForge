import { Search } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef } from "react";
import { useGitOpsStore as useRepositoryStore } from "@/core/stores/domain/git-ops";
import { getOrderedCategories, useCommandRegistry } from "../commandRegistry";
import { searchCommands } from "../fuzzySearch";
import { usePaletteStore as useCommandPaletteStore } from "../paletteStore";
import { CommandPaletteItem } from "./CommandPaletteItem";

export function CommandPalette() {
  const {
    paletteIsOpen: isOpen,
    paletteQuery: query,
    paletteSelectedIndex: selectedIndex,
    closePalette: close,
    setPaletteQuery: setQuery,
    setPaletteSelectedIndex: setSelectedIndex,
  } = useCommandPaletteStore();

  const previousFocusRef = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const shouldReduceMotion = useReducedMotion();

  // Subscribe to commands Map -- re-renders on any register/unregister
  const commandsMap = useCommandRegistry((s) => s.items);
  // enabled() predicates read the repository store imperatively (most are
  // `() => !!repoStatus`), so repoStatus must invalidate the enabled list.
  const repoStatus = useRepositoryStore((s) => s.repoStatus);

  // Re-evaluate enabled() whenever the registry, the repository or the
  // open state changes. Opening the palette is a dependency on purpose: it
  // guarantees a fresh evaluation for predicates that read state this
  // component cannot subscribe to (e.g. an extension's own store).
  // biome-ignore lint/correctness/useExhaustiveDependencies: repoStatus and isOpen are read imperatively by the enabled() callbacks; they must invalidate the memo.
  const enabledCommands = useMemo(
    () =>
      Array.from(commandsMap.values()).filter((cmd) =>
        cmd.enabled ? cmd.enabled() : true,
      ),
    [commandsMap, repoStatus, isOpen],
  );
  // Group by category when query is empty (core first, then extension
  // alphabetically). `results` must follow the displayed order: selection,
  // Enter and clicks all index into it.
  const { results, groupedResults } = useMemo(() => {
    const scored = searchCommands(query, enabledCommands);
    if (query.trim()) return { results: scored, groupedResults: null };
    const groups = getOrderedCategories()
      .map((category) => ({
        category,
        items: scored.filter((item) => item.command.category === category),
      }))
      .filter((group) => group.items.length > 0);
    return {
      results: groups.flatMap((group) => group.items),
      groupedResults: groups,
    };
  }, [query, enabledCommands]);

  // Clamp selectedIndex when results list shrinks (e.g., extension disabled while palette open)
  useEffect(() => {
    if (results.length > 0 && selectedIndex >= results.length) {
      setSelectedIndex(Math.max(0, results.length - 1));
    }
  }, [results.length, selectedIndex, setSelectedIndex]);

  // Focus management
  useEffect(() => {
    if (isOpen) {
      previousFocusRef.current = document.activeElement as HTMLElement;
      // Small delay to ensure the input is rendered
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    } else if (previousFocusRef.current) {
      previousFocusRef.current.focus();
      previousFocusRef.current = null;
    }
  }, [isOpen]);

  // Scroll selected into view
  useEffect(() => {
    if (!isOpen) return;
    const el = document.querySelector(
      `[data-command-index="${selectedIndex}"]`,
    );
    el?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, isOpen]);

  const run = (index: number) => {
    // First, for a dialog that opens to know where the focus goes back to
    previousFocusRef.current?.focus();
    previousFocusRef.current = null;
    results[index].command.action();
    close();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        setSelectedIndex(
          results.length > 0 ? (selectedIndex + 1) % results.length : 0,
        );
        break;
      case "ArrowUp":
        e.preventDefault();
        setSelectedIndex(
          results.length > 0
            ? (selectedIndex - 1 + results.length) % results.length
            : 0,
        );
        break;
      case "Enter":
        e.preventDefault();
        if (results[selectedIndex]) run(selectedIndex);
        break;
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        close();
        break;
      case "Tab":
        e.preventDefault();
        break;
    }
  };

  if (!isOpen) return null;

  // Flat index tracker for grouped rendering
  let flatIndex = 0;

  const duration = shouldReduceMotion ? 0 : 0.15;

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            key="backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration }}
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm"
            onClick={close}
          />
          <motion.div
            key="palette"
            initial={{ opacity: 0, scale: 0.98, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: -8 }}
            transition={{ duration, ease: "easeOut" as const }}
            className="fixed top-[15%] left-1/2 -translate-x-1/2 z-50 w-full max-w-140"
          >
            <div className="bg-ctp-mantle border border-ctp-surface0 rounded-lg shadow-xl overflow-hidden">
              {/* Search input */}
              <div className="flex items-center gap-3 px-4 py-3 border-b border-ctp-surface0">
                <Search className="w-4 h-4 text-ctp-overlay0 shrink-0" />
                <input
                  ref={inputRef}
                  role="combobox"
                  aria-expanded={true}
                  aria-controls="command-palette-list"
                  aria-activedescendant={
                    results[selectedIndex]
                      ? `cmd-${results[selectedIndex].command.id}`
                      : undefined
                  }
                  aria-autocomplete="list"
                  aria-label="Search commands"
                  className="w-full bg-transparent text-ctp-text placeholder:text-ctp-overlay0 outline-none text-sm"
                  placeholder="Type a command..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={handleKeyDown}
                />
              </div>

              {/* Results list */}
              <div
                id="command-palette-list"
                role="listbox"
                // A click beside a command must not take the keys from the input.
                onMouseDown={(e) => e.preventDefault()}
                aria-label="Commands"
                className="max-h-80 overflow-y-auto py-1"
              >
                {results.length > 0 ? (
                  groupedResults ? (
                    // Grouped by category when no query
                    groupedResults.map((group) => (
                      <div key={group.category} role="presentation">
                        <div className="text-xs text-ctp-overlay0 uppercase tracking-wider px-3 pt-2 pb-1">
                          {group.category}
                        </div>
                        <div role="group" aria-label={group.category}>
                          {group.items.map((scored) => {
                            const currentIndex = flatIndex++;
                            return (
                              <div
                                key={scored.command.id}
                                id={`cmd-${scored.command.id}`}
                                role="option"
                                aria-selected={currentIndex === selectedIndex}
                              >
                                <CommandPaletteItem
                                  command={scored.command}
                                  isSelected={currentIndex === selectedIndex}
                                  matchedRanges={scored.matchedRanges}
                                  onClick={() => run(currentIndex)}
                                  index={currentIndex}
                                />
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))
                  ) : (
                    // Flat results when query is active
                    results.map((scored, i) => (
                      <div
                        key={scored.command.id}
                        id={`cmd-${scored.command.id}`}
                        role="option"
                        aria-selected={i === selectedIndex}
                      >
                        <CommandPaletteItem
                          command={scored.command}
                          isSelected={i === selectedIndex}
                          matchedRanges={scored.matchedRanges}
                          onClick={() => run(i)}
                          index={i}
                        />
                      </div>
                    ))
                  )
                ) : (
                  <div
                    role="presentation"
                    className="px-4 py-8 text-center text-sm text-ctp-overlay0"
                  >
                    No matching commands
                  </div>
                )}
              </div>

              {/* Screen reader result count */}
              <div aria-live="polite" className="sr-only">
                {results.length} {results.length === 1 ? "command" : "commands"}{" "}
                available
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

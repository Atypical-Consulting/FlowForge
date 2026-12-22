import { useCallback, useState } from "react";

/**
 * Multi-selection over `branchNames`. Names that leave the list (scope change,
 * branch deleted elsewhere) drop out of the selection, so a bulk action never
 * touches something the user can no longer see.
 */
export function useBulkSelect(branchNames: string[]) {
  const [picked, setSelected] = useState<Set<string>>(new Set());
  const selected = new Set(branchNames.filter((name) => picked.has(name)));
  const [selectionMode, setSelectionMode] = useState(false);
  const [lastSelected, setLastSelected] = useState<string | null>(null);

  const toggleSelect = useCallback(
    (name: string, shiftKey: boolean) => {
      setSelected((prev) => {
        const next = new Set(prev);
        if (shiftKey && lastSelected) {
          const startIdx = branchNames.indexOf(lastSelected);
          const endIdx = branchNames.indexOf(name);
          if (startIdx !== -1 && endIdx !== -1) {
            const [from, to] =
              startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
            for (let i = from; i <= to; i++) {
              next.add(branchNames[i]);
            }
          }
        } else {
          if (next.has(name)) {
            next.delete(name);
          } else {
            next.add(name);
          }
        }
        return next;
      });
      setLastSelected(name);
    },
    [branchNames, lastSelected],
  );

  const selectAllMerged = useCallback((mergedBranchNames: string[]) => {
    setSelected(new Set(mergedBranchNames));
  }, []);

  const clearSelection = useCallback(() => {
    setSelected(new Set());
    setLastSelected(null);
  }, []);

  const enterSelectionMode = useCallback(() => {
    setSelectionMode(true);
  }, []);

  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setSelected(new Set());
    setLastSelected(null);
  }, []);

  return {
    selected,
    selectedCount: selected.size,
    selectionMode,
    toggleSelect,
    selectAllMerged,
    clearSelection,
    enterSelectionMode,
    exitSelectionMode,
    isSelected: (name: string) => selected.has(name),
  };
}

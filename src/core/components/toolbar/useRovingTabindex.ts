import { useCallback, useState } from "react";

/**
 * ARIA roving tabindex keyboard navigation for toolbar pattern.
 *
 * Returns `activeIndex`, `getTabIndex(i)`, and `handleKeyDown`.
 * Arrow Left/Right wrap around. Home/End jump to first/last.
 * Tab/Shift+Tab exit the toolbar naturally (no prevention).
 */
export function useRovingTabindex(itemCount: number) {
  const [lastIndex, setLastIndex] = useState(0);
  // Actions come and go: some item must always be reachable with Tab.
  const activeIndex = Math.max(0, Math.min(lastIndex, itemCount - 1));

  const getTabIndex = useCallback(
    (index: number): 0 | -1 => (index === activeIndex ? 0 : -1),
    [activeIndex],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (itemCount === 0) return;

      const items = Array.from(
        e.currentTarget.querySelectorAll<HTMLElement>("[data-toolbar-item]"),
      );
      // A click moves the focus too, and actions come and go before it.
      const focused = items.findIndex((i) =>
        i.contains(document.activeElement),
      );
      const current = focused >= 0 ? focused : activeIndex;
      let newIndex: number | null = null;

      switch (e.key) {
        case "ArrowRight":
          e.preventDefault();
          newIndex = (current + 1) % itemCount;
          break;
        case "ArrowLeft":
          e.preventDefault();
          newIndex = (current - 1 + itemCount) % itemCount;
          break;
        case "Home":
          e.preventDefault();
          newIndex = 0;
          break;
        case "End":
          e.preventDefault();
          newIndex = itemCount - 1;
          break;
        default:
          return;
      }

      setLastIndex(newIndex);

      // Focus the element at the new index
      const item = items[newIndex];
      // A custom widget is wrapped: focus the control inside.
      (item?.querySelector<HTMLElement>("button") ?? item)?.focus();
    },
    [activeIndex, itemCount],
  );

  return { activeIndex, getTabIndex, handleKeyDown };
}

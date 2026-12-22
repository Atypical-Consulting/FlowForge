import { motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useRef } from "react";
import { MenuDivider } from "./MenuDivider";
import { MenuItem } from "./MenuItem";
import type { MenuEntryDef, MenuItemDef } from "./menu-definitions";
import { useMenuCommands } from "./useMenuCommands";

const slideDown = {
  hidden: { opacity: 0, y: -8 },
  show: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.15, ease: "easeOut" },
  },
  exit: {
    opacity: 0,
    y: -8,
    transition: { duration: 0.1, ease: "easeIn" },
  },
};

const noMotion = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { duration: 0 } },
  exit: { opacity: 0, transition: { duration: 0 } },
};

interface MenuDropdownProps {
  label: string;
  items: MenuEntryDef[];
  highlightedIndex: number;
  onItemClick: (item: MenuItemDef) => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
  onSetHighlightedIndex: (index: number) => void;
}

export function MenuDropdown({
  label,
  items,
  highlightedIndex,
  onItemClick,
  onKeyDown,
  onSetHighlightedIndex,
}: MenuDropdownProps) {
  const shouldReduceMotion = useReducedMotion();
  const containerRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const resolveCommand = useMenuCommands();

  // Focus the container on mount for keyboard navigation
  useEffect(() => {
    containerRef.current?.focus();
  }, []);

  // Build action index mapping (skip dividers)
  let actionIndex = 0;

  return (
    <motion.div
      ref={containerRef}
      variants={shouldReduceMotion ? noMotion : slideDown}
      initial="hidden"
      animate="show"
      exit="exit"
      role="menu"
      aria-label={label}
      aria-activedescendant={
        highlightedIndex >= 0 ? `${id}-${highlightedIndex}` : undefined
      }
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return onKeyDown(e);
        // Focus stays on the menu, so activate the highlighted item ourselves
        // and keep the global Enter hotkey out of it.
        e.preventDefault();
        e.stopPropagation();
        containerRef.current
          ?.querySelectorAll<HTMLElement>('[role="menuitem"]')
          [highlightedIndex]?.click();
      }}
      className="absolute top-full left-0 z-50 mt-1 w-max min-w-[220px] py-1 bg-ctp-mantle border border-ctp-surface0 rounded-lg shadow-xl shadow-black/20 outline-none"
    >
      {items.map((item) => {
        if (item.type === "divider") {
          return <MenuDivider key={item.id} />;
        }

        const currentActionIndex = actionIndex++;
        const { command, disabled: isDisabled } = resolveCommand(
          item.commandId,
        );

        return (
          <MenuItem
            key={item.id}
            id={`${id}-${currentActionIndex}`}
            label={item.label}
            icon={item.icon}
            shortcut={command?.shortcut}
            disabled={isDisabled}
            isHighlighted={currentActionIndex === highlightedIndex}
            onClick={() => onItemClick(item)}
            onMouseEnter={() => onSetHighlightedIndex(currentActionIndex)}
          />
        );
      })}
    </motion.div>
  );
}

import { useCallback } from "react";
import {
  executeCommand,
  getCommandById,
} from "@/framework/command-palette/commandRegistry";
import { MenuBarItem } from "./MenuBarItem";
import type { MenuEntryDef, MenuItemDef } from "./menu-definitions";
import { menuDefinitions } from "./menu-definitions";
import { useMenuBar } from "./useMenuBar";
import { useMenuCommands } from "./useMenuCommands";

/** The entries that apply, without a divider at either end or two in a row. */
function applicable(
  items: MenuEntryDef[],
  isEnabled: (commandId: string) => boolean,
): MenuEntryDef[] {
  return items
    .filter((item) => item.type === "divider" || isEnabled(item.commandId))
    .filter(
      (item, i, all) =>
        item.type === "action" ||
        (i > 0 && all[i - 1].type === "action" && i < all.length - 1),
    )
    .filter((item, i, all) => item.type === "action" || i < all.length - 1);
}

export function MenuBar() {
  const resolveCommand = useMenuCommands();
  const menus = menuDefinitions
    .map((menu) => ({
      ...menu,
      items: applicable(menu.items, (id) => !resolveCommand(id).disabled),
    }))
    .filter((menu) => menu.items.length > 0);
  const {
    activeMenu,
    highlightedIndex,
    containerRef,
    toggleMenu,
    closeMenu,
    handleTriggerKeyDown,
    handleItemKeyDown,
    handleTriggerMouseEnter,
    setHighlightedIndex,
  } = useMenuBar(menus.map((m) => m.id));

  const handleItemClick = useCallback(
    (item: MenuItemDef) => {
      const command = getCommandById(item.commandId);
      if (!command) return;
      if (command.enabled && !command.enabled()) return;
      closeMenu();
      executeCommand(item.commandId);
    },
    [closeMenu],
  );

  return (
    <nav
      ref={containerRef}
      aria-label="Application menu"
      className="flex shrink-0 items-center"
    >
      {menus.map((menu, idx) => (
        <MenuBarItem
          key={menu.id}
          label={menu.label}
          menuId={menu.id}
          isOpen={activeMenu === menu.id}
          items={menu.items}
          highlightedIndex={activeMenu === menu.id ? highlightedIndex : -1}
          tabIndex={idx === 0 ? 0 : -1}
          onToggle={() => toggleMenu(menu.id)}
          onMouseEnter={() => handleTriggerMouseEnter(menu.id)}
          onTriggerKeyDown={(e) => handleTriggerKeyDown(e, menu.id)}
          onItemClick={handleItemClick}
          onItemKeyDown={(e) =>
            handleItemKeyDown(
              e,
              menu.items.filter((i) => i.type === "action").length,
            )
          }
          onSetHighlightedIndex={setHighlightedIndex}
        />
      ))}
    </nav>
  );
}

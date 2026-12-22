import { act, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import {
  type ContextMenuItem,
  useContextMenuRegistry,
} from "@/framework/extension-system/contextMenuRegistry";
import { ContextMenuPortal, clampMenuPosition } from "./ContextMenu";
import { Dialog, DialogContent } from "./dialog";

const makeItem = (
  overrides: Partial<ContextMenuItem> & { id: string },
): ContextMenuItem => ({
  label: overrides.id,
  location: "file-tree",
  execute: () => {},
  ...overrides,
});

function openMenu(position = { x: 10, y: 10 }) {
  act(() => {
    useContextMenuRegistry
      .getState()
      .showMenu(position, "file-tree", { location: "file-tree" });
  });
}

describe("ContextMenuPortal", () => {
  beforeEach(() => {
    useContextMenuRegistry.setState({ items: new Map(), activeMenu: null });
    useContextMenuRegistry
      .getState()
      .register(makeItem({ id: "one", label: "First" }));
  });

  it("renders nothing when no menu is active", () => {
    render(<ContextMenuPortal />);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("renders the active menu items", () => {
    render(<ContextMenuPortal />);
    openMenu();
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "First" })).toBeInTheDocument();
  });

  it("closes on Escape", () => {
    render(<ContextMenuPortal />);
    openMenu();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(useContextMenuRegistry.getState().activeMenu).toBeNull();
  });

  it("keeps Escape from also reaching the global shortcuts", () => {
    const goBack = vi.fn();
    document.addEventListener("keydown", goBack);
    render(<ContextMenuPortal />);
    openMenu();
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "First" }), {
      key: "Escape",
    });
    document.removeEventListener("keydown", goBack);
    expect(goBack).not.toHaveBeenCalled();
  });

  it("moves between items with the arrow keys and gives the focus back", () => {
    useContextMenuRegistry
      .getState()
      .register(makeItem({ id: "two", label: "Second" }));
    render(
      <>
        <button type="button">row</button>
        <ContextMenuPortal />
      </>,
    );
    screen.getByRole("button", { name: "row" }).focus();
    openMenu();
    const press = (key: string) =>
      fireEvent.keyDown(document.activeElement as Element, { key });

    press("ArrowDown");
    expect(screen.getByRole("menuitem", { name: "Second" })).toHaveFocus();
    press("ArrowDown");
    expect(screen.getByRole("menuitem", { name: "First" })).toHaveFocus();
    press("ArrowUp");
    expect(screen.getByRole("menuitem", { name: "Second" })).toHaveFocus();
    press("Escape");
    expect(screen.getByRole("button", { name: "row" })).toHaveFocus();
  });

  it("gives the focus back after the dialog an item opened", () => {
    function Page() {
      const [isOpen, setIsOpen] = useState(false);
      useEffect(() => {
        useContextMenuRegistry.getState().register(
          makeItem({
            id: "one",
            label: "Ask",
            execute: () => setIsOpen(true),
          }),
        );
      }, []);
      return (
        <>
          <button type="button">row</button>
          <ContextMenuPortal />
          <Dialog open={isOpen} onOpenChange={setIsOpen}>
            <DialogContent>
              <button type="button">Cancel</button>
            </DialogContent>
          </Dialog>
        </>
      );
    }
    render(<Page />);
    screen.getByRole("button", { name: "row" }).focus();
    openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Ask" }));
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("button", { name: "row" })).toHaveFocus();
  });

  it("closes on click outside (backdrop)", () => {
    render(<ContextMenuPortal />);
    openMenu();
    const menu = screen.getByRole("menu");
    const backdrop = menu.parentElement as HTMLElement;
    fireEvent.click(backdrop);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("stays open when clicking inside the menu surface", () => {
    render(<ContextMenuPortal />);
    openMenu();
    fireEvent.click(screen.getByRole("menu"));
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("closes on scroll anywhere in the document", () => {
    render(<ContextMenuPortal />);
    openMenu();
    const scroller = document.createElement("div");
    document.body.appendChild(scroller);
    act(() => {
      scroller.dispatchEvent(new Event("scroll", { bubbles: false }));
    });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    scroller.remove();
  });

  it("closes on window resize", () => {
    render(<ContextMenuPortal />);
    openMenu();
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("executes the item with the active context and closes", () => {
    const execute = vi.fn();
    useContextMenuRegistry
      .getState()
      .register(makeItem({ id: "two", label: "Second", execute }));
    render(<ContextMenuPortal />);
    openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Second" }));
    expect(execute).toHaveBeenCalledWith({ location: "file-tree" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("never positions the menu past the viewport edge", () => {
    render(<ContextMenuPortal />);
    openMenu({ x: window.innerWidth + 500, y: window.innerHeight + 500 });
    const menu = screen.getByRole("menu");
    const left = Number.parseFloat(menu.style.left);
    const top = Number.parseFloat(menu.style.top);
    expect(left).toBeLessThan(window.innerWidth);
    expect(top).toBeLessThan(window.innerHeight);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(top).toBeGreaterThanOrEqual(0);
  });
});

describe("clampMenuPosition", () => {
  const viewport = { width: 1000, height: 800 };
  const size = { width: 200, height: 100 };

  it("keeps a position that already fits", () => {
    expect(clampMenuPosition({ x: 100, y: 100 }, size, viewport)).toEqual({
      left: 100,
      top: 100,
    });
  });

  it("shifts the menu back inside when it would overflow", () => {
    expect(clampMenuPosition({ x: 950, y: 780 }, size, viewport)).toEqual({
      left: 1000 - 200 - 8,
      top: 800 - 100 - 8,
    });
  });

  it("never returns a negative offset", () => {
    const huge = { width: 2000, height: 2000 };
    expect(clampMenuPosition({ x: 0, y: 0 }, huge, viewport)).toEqual({
      left: 8,
      top: 8,
    });
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerCommand } from "@/framework/command-palette/commandRegistry";
import { fireEvent, render, screen, waitFor } from "../../../test-utils";
import { MenuBar } from "../MenuBar";
import { menuDefinitions } from "../menu-definitions";

const OPEN_STYLE = "bg-ctp-surface0";

function getTrigger(label: string): HTMLElement {
  return screen.getByRole("menuitem", { name: label });
}

async function expectMenuClosed() {
  // The dropdown leaves through an AnimatePresence exit transition.
  await waitFor(() =>
    expect(screen.queryByRole("menu")).not.toBeInTheDocument(),
  );
}

beforeEach(() => {
  registerCommand({
    id: "open-settings",
    title: "Open Settings",
    category: "Settings",
    action: () => {},
  });
});

describe("MenuBar open/close state", () => {
  it("shows the trigger as open while its dropdown is open", () => {
    render(<MenuBar />);
    fireEvent.click(getTrigger("File"));

    expect(getTrigger("File")).toHaveAttribute("aria-expanded", "true");
    expect(getTrigger("File")).toHaveClass(OPEN_STYLE);
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("resets the trigger to its idle style when Escape closes the dropdown", async () => {
    render(<MenuBar />);
    fireEvent.click(getTrigger("File"));

    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    const trigger = getTrigger("File");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).not.toHaveClass(OPEN_STYLE);
    // Keyboard focus returns to the trigger (rendered as a focus ring, not
    // as the "open" fill).
    expect(trigger).toHaveFocus();
    expect(trigger.className).toContain("focus-visible:ring-1");
    await expectMenuClosed();
  });

  it("resets the trigger when Escape is pressed on the trigger itself", async () => {
    render(<MenuBar />);
    fireEvent.click(getTrigger("File"));

    fireEvent.keyDown(getTrigger("File"), { key: "Escape" });

    expect(getTrigger("File")).toHaveAttribute("aria-expanded", "false");
    expect(getTrigger("File")).not.toHaveClass(OPEN_STYLE);
    await expectMenuClosed();
  });

  it("does not swallow Escape when no menu is open", () => {
    render(<MenuBar />);
    const notPrevented = fireEvent.keyDown(getTrigger("File"), {
      key: "Escape",
    });

    // Not prevented: the global Escape hotkey (pop blade) may still run.
    expect(notPrevented).toBe(true);
  });

  it("resets the trigger on an outside click", async () => {
    render(<MenuBar />);
    fireEvent.click(getTrigger("File"));
    expect(getTrigger("File")).toHaveClass(OPEN_STYLE);

    fireEvent.mouseDown(document.body);

    expect(getTrigger("File")).toHaveAttribute("aria-expanded", "false");
    expect(getTrigger("File")).not.toHaveClass(OPEN_STYLE);
    await expectMenuClosed();
  });
});

describe("MenuBar keyboard activation", () => {
  it.each(["Enter", " "])("runs the highlighted item on %j", async (key) => {
    const [menu] = menuDefinitions;
    const items = menu.items.filter((i) => i.type === "action");
    const actions = items.slice(0, 2).map((item) => {
      const action = vi.fn();
      registerCommand({
        id: item.commandId,
        title: item.label,
        category: "Navigation",
        action,
      });
      return action;
    });
    render(<MenuBar />);
    fireEvent.keyDown(getTrigger(menu.label), { key: "Enter" });
    fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByRole("menu"), { key });

    expect(actions[0]).not.toHaveBeenCalled();
    expect(actions[1]).toHaveBeenCalledOnce();
    await expectMenuClosed();
  });
});

it("tells which entry the arrow keys are on", () => {
  render(<MenuBar />);
  fireEvent.click(getTrigger("File"));
  const menu = screen.getByRole("menu", { name: "File" });

  fireEvent.mouseEnter(screen.getByRole("menuitem", { name: /Settings/ }));

  expect(menu).toHaveAttribute(
    "aria-activedescendant",
    screen.getByRole("menuitem", { name: /Settings/ }).id,
  );
});

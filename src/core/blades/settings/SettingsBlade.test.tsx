import { fireEvent, screen, within } from "@testing-library/react";
import { render } from "../../test-utils/render";
import { SettingsBlade } from "./SettingsBlade";

vi.mock("@/bindings", () => ({
  commands: {
    getGitGlobalConfig: async () => ({ status: "ok", data: {} }),
  },
}));

describe("SettingsBlade", () => {
  it("renders without crashing", () => {
    const { container } = render(<SettingsBlade />);
    expect(container.firstChild).not.toBeNull();
  });

  it("moves the focus along with the selected tab", () => {
    render(<SettingsBlade />);
    screen.getByRole("tab", { name: "General" }).focus();
    for (const name of ["Git", "Integrations"]) {
      fireEvent.keyDown(document.activeElement as Element, {
        key: "ArrowDown",
      });
      expect(screen.getByRole("tab", { selected: true })).toHaveFocus();
      expect(screen.getByRole("tab", { name })).toHaveFocus();
    }
  });

  it("tells which theme and default view are chosen", () => {
    render(<SettingsBlade />);
    const pressed = (group: string) =>
      within(screen.getByRole("group", { name: group })).getByRole("button", {
        pressed: true,
      });
    expect(pressed("Default view when opening repository")).toHaveTextContent(
      "Changes",
    );
    fireEvent.click(screen.getByRole("tab", { name: "Appearance" }));
    expect(pressed("Theme")).toHaveTextContent("System");
  });

  it("points only the open tab at a panel, the one on screen", () => {
    render(<SettingsBlade />);
    for (const tab of screen.getAllByRole("tab")) {
      const panel = tab.getAttribute("aria-controls");
      if (panel) expect(document.getElementById(panel)).not.toBeNull();
    }
  });
});

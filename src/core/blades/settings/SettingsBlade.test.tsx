import { fireEvent, screen } from "@testing-library/react";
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
});

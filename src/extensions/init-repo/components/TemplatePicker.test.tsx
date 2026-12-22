import userEvent from "@testing-library/user-event";
import { render, screen } from "../../../core/test-utils/render";

const list = vi.hoisted(() => vi.fn());
vi.mock("../../../bindings", () => ({
  commands: { listGitignoreTemplates: list },
}));

import { useInitRepoStore } from "../store";
import { TemplatePicker } from "./TemplatePicker";

describe("TemplatePicker", () => {
  beforeEach(() => {
    list.mockResolvedValue({
      status: "ok",
      data: {
        source: "bundled",
        templates: [{ name: "Go" }, { name: "Rust" }],
      },
    });
  });

  it("does not call a list that failed to load an empty search", async () => {
    list.mockRejectedValue(new Error("offline"));
    render(<TemplatePicker />);
    expect(
      await screen.findByRole("alert", {}, { timeout: 5_000 }),
    ).toHaveTextContent("offline");
    expect(screen.queryByText(/No templates match/)).toBeNull();
  });

  it("selects a template from the keyboard", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    useInitRepoStore.getState().reset();
    render(<TemplatePicker />);
    const rust = await screen.findByRole("option", { name: "Rust" });

    screen.getByRole("listbox", { name: "Gitignore templates" }).focus();
    await userEvent.keyboard("{ArrowDown}{ArrowDown} ");

    expect(screen.getByRole("listbox")).toHaveAttribute(
      "aria-activedescendant",
      rust.id,
    );
    expect(rust).toHaveAttribute("aria-selected", "true");
    expect(useInitRepoStore.getState().selectedTemplates).toEqual(["Rust"]);
  });
});

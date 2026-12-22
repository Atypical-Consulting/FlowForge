import userEvent from "@testing-library/user-event";
import { render, screen } from "../../../core/test-utils/render";

vi.mock("../../../bindings", () => ({
  commands: {
    listGitignoreTemplates: async () => ({
      status: "ok",
      data: {
        source: "bundled",
        templates: [{ name: "Go" }, { name: "Rust" }],
      },
    }),
  },
}));

import { useInitRepoStore } from "../store";
import { TemplatePicker } from "./TemplatePicker";

describe("TemplatePicker", () => {
  it("selects a template from the keyboard", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    useInitRepoStore.getState().reset();
    render(<TemplatePicker />);
    const rust = await screen.findByRole("option", { name: "Rust" });

    screen.getByRole("listbox", { name: "Gitignore templates" }).focus();
    await userEvent.keyboard("{ArrowDown}{ArrowDown} ");

    expect(rust).toHaveAttribute("aria-selected", "true");
    expect(useInitRepoStore.getState().selectedTemplates).toEqual(["Rust"]);
  });
});

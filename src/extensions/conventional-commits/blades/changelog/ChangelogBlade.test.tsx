import { render } from "../../../../core/test-utils/render";

const mockCommands = vi.hoisted(() => ({
  generateChangelogCmd: vi.fn().mockResolvedValue({
    status: "ok",
    data: { markdown: "", commitCount: 0, groups: [] },
  }),
}));

vi.mock("../../../../bindings", () => ({
  commands: mockCommands,
}));

import { resetAllStores } from "@/framework/stores/registry";
import { ChangelogBlade } from "./ChangelogBlade";
import { useChangelogStore } from "./store";

describe("ChangelogBlade", () => {
  it("renders without crashing", () => {
    const { container } = render(<ChangelogBlade />);
    expect(container.firstChild).not.toBeNull();
  });

  it("does not show a changelog that arrives after the repository changed", async () => {
    let finish: (value: unknown) => void = () => {};
    mockCommands.generateChangelogCmd.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const generating = useChangelogStore.getState().generate();
    resetAllStores();
    finish({
      status: "ok",
      data: { markdown: "# Old", commitCount: 1, groups: [] },
    });
    await generating;
    expect(useChangelogStore.getState()).toMatchObject({
      changelog: null,
      isGenerating: false,
    });
  });
});

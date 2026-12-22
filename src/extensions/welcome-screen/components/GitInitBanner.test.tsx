import { fireEvent, render, screen } from "../../../core/test-utils/render";

const mockCommands = vi.hoisted(() => ({ gitInit: vi.fn() }));
vi.mock("../../../bindings", () => ({ commands: mockCommands }));

import { GitInitFallbackBanner } from "./GitInitFallbackBanner";

describe("GitInitFallbackBanner", () => {
  it("shows the reason when git init fails", async () => {
    mockCommands.gitInit.mockResolvedValue({
      status: "error",
      error: { type: "OperationFailed", message: "Permission denied" },
    });
    render(
      <GitInitFallbackBanner
        path="/work/app"
        onDismiss={vi.fn()}
        onComplete={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run git init" }));
    expect(await screen.findByText("Permission denied")).toBeInTheDocument();
  });
});

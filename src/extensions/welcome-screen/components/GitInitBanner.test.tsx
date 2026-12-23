import { fireEvent, render, screen } from "../../../core/test-utils/render";

const mockCommands = vi.hoisted(() => ({
  gitInit: vi.fn(),
  getGitGlobalConfig: vi.fn(async () => ({ status: "ok", data: {} })),
}));
vi.mock("../../../bindings", () => ({ commands: mockCommands }));

import { GitInitBanner } from "./GitInitBanner";
import { GitInitFallbackBanner } from "./GitInitFallbackBanner";

describe("git init banners", () => {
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

  it("names the folder, not its whole path, on Windows", () => {
    render(
      <GitInitBanner
        path={"C:\\work\\app"}
        onDismiss={vi.fn()}
        onSetup={vi.fn()}
      />,
    );
    expect(screen.getByText(/Initialize “app”/)).toBeInTheDocument();
  });
});

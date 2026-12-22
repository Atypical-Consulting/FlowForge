import { act, render, screen } from "../../../core/test-utils/render";

const mockCommands = vi.hoisted(() => ({
  isGitRepository: vi.fn(),
  openRepository: vi.fn(),
}));
const webview = vi.hoisted(() => ({
  emit: (_event: unknown) => {},
}));

vi.mock("../../../bindings", () => ({ commands: mockCommands }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async (handler: (event: unknown) => void) => {
      webview.emit = (payload) => handler({ payload });
      return () => {};
    },
  }),
}));

import { WelcomeContent } from "./WelcomeContent";

describe("WelcomeContent", () => {
  beforeEach(() => vi.clearAllMocks());

  it("opens a folder dropped on the window", async () => {
    mockCommands.isGitRepository.mockResolvedValue({
      status: "ok",
      data: true,
    });
    mockCommands.openRepository.mockResolvedValue({
      status: "ok",
      data: { repoPath: "/dropped" },
    });
    render(<WelcomeContent />);

    await act(async () => webview.emit({ type: "enter", paths: ["/dropped"] }));
    expect(
      screen.getByText("Drop folder to open repository"),
    ).toBeInTheDocument();

    await act(async () => webview.emit({ type: "drop", paths: ["/dropped"] }));
    expect(mockCommands.openRepository).toHaveBeenCalledWith("/dropped");
    expect(screen.queryByText("Drop folder to open repository")).toBeNull();
  });
});

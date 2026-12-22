import { useToastStore } from "@/framework/stores/toast";
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../core/test-utils/render";

const mockCommands = vi.hoisted(() => ({
  openRepository: vi.fn(),
  openInTerminal: vi.fn(),
  getRepoHealthQuick: vi.fn(),
}));

vi.mock("../../../bindings", () => ({ commands: mockCommands }));
vi.mock("@/framework/stores/persistence/tauri", () => ({
  getStore: async () => ({
    get: async () => [{ path: "/work/app", name: "app", lastOpened: 1 }],
    set: async () => {},
    save: async () => {},
  }),
}));

import { RecentRepos } from "./RecentRepos";

describe("RecentRepos", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCommands.openRepository.mockResolvedValue({
      status: "ok",
      data: { repoPath: "/work/app" },
    });
  });

  it("does not open the repository when Enter is pressed on one of its buttons", async () => {
    render(<RecentRepos />);
    const card = await screen.findByRole("button", { name: /\/work\/app/ });

    fireEvent.keyDown(screen.getByRole("button", { name: "Pin repository" }), {
      key: "Enter",
    });
    expect(mockCommands.openRepository).not.toHaveBeenCalled();

    fireEvent.keyDown(card, { key: " " });
    expect(mockCommands.openRepository).toHaveBeenCalledWith("/work/app");
  });

  it("reports a terminal that could not be opened", async () => {
    mockCommands.openInTerminal.mockResolvedValue({
      status: "error",
      error: { type: "OperationFailed", message: "iTerm is not installed" },
    });
    render(<RecentRepos />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Open in terminal" }),
    );

    await waitFor(() =>
      expect(useToastStore.getState().toasts[0]?.message).toBe(
        "Could not open the terminal: iTerm is not installed",
      ),
    );
  });
});

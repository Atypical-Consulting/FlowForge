import { open } from "@tauri-apps/plugin-dialog";
import { useToastStore } from "@/framework/stores/toast";
import { useGitOpsStore } from "../../../core/stores/domain/git-ops";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../core/test-utils/render";

const mockCommands = vi.hoisted(() => ({
  cloneRepository: vi.fn(),
  cancelClone: vi.fn(),
  openRepository: vi.fn(),
}));

vi.mock("../../../bindings", () => ({ commands: mockCommands }));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("@tauri-apps/api/path", () => ({
  homeDir: vi.fn().mockResolvedValue("/home/me"),
}));

import { CloneForm } from "./CloneForm";

const typeUrl = (url: string) =>
  fireEvent.change(screen.getByLabelText("Repository URL"), {
    target: { value: url },
  });

describe("CloneForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useToastStore.getState().clearAll();
    useGitOpsStore.getState().resetClone();
  });

  it("proposes a real folder in the home directory", async () => {
    render(<CloneForm />);
    typeUrl("https://example.test/team/app.git");

    expect(
      await screen.findByDisplayValue("/home/me/repo/app"),
    ).toBeInTheDocument();
  });

  it("clones into a new folder inside the one that was picked", async () => {
    vi.mocked(open).mockResolvedValue("/work");
    render(<CloneForm />);
    fireEvent.click(screen.getByRole("button", { name: "Choose folder" }));
    expect(await screen.findByDisplayValue("/work")).toBeInTheDocument();

    typeUrl("https://example.test/team/app.git");
    expect(await screen.findByDisplayValue("/work/app")).toBeInTheDocument();
  });

  it("says why the folder dialog did not open", async () => {
    vi.mocked(open).mockRejectedValueOnce(new Error("no portal"));
    render(<CloneForm />);
    fireEvent.click(screen.getByRole("button", { name: "Choose folder" }));
    await waitFor(() =>
      expect(useToastStore.getState().toasts[0]?.message).toBe(
        "Could not choose a folder: no portal",
      ),
    );
  });

  it.each([
    [" https://example.test/team/app/ ", "https://example.test/team/app"],
    ["ssh://git@example.test:22/team/app.git", null],
    ["deploy@example.test:team/app.git", null],
    ["work:team/app.git", null], // a Host of ~/.ssh/config
    ["/srv/git/app.git", null],
    ["\\\\server\\share\\app.git", null], // a network folder of Windows
  ])("accepts the address %s", async (typed, sent) => {
    mockCommands.cloneRepository.mockReturnValue(new Promise(() => {}));
    render(<CloneForm />);
    typeUrl(typed);
    await screen.findByDisplayValue("/home/me/repo/app");
    fireEvent.click(screen.getByRole("button", { name: "Clone" }));

    await waitFor(() =>
      expect(mockCommands.cloneRepository).toHaveBeenCalledWith(
        sent ?? typed,
        "/home/me/repo/app",
        expect.anything(),
      ),
    );
  });

  it("rejects what cannot be a repository address", async () => {
    render(<CloneForm />);
    for (const address of [
      "not/an address",
      "ftp://example.test/app",
      "https:/example.test/app",
    ]) {
      typeUrl(address);
      expect(screen.getByRole("button", { name: "Clone" })).toBeDisabled();
    }
  });

  it("cancels a running clone and goes back to the form", async () => {
    let fail: (result: unknown) => void = () => {};
    mockCommands.cloneRepository.mockReturnValue(
      new Promise((resolve) => {
        fail = resolve;
      }),
    );
    mockCommands.cancelClone.mockImplementation(async () =>
      fail({
        status: "error",
        error: { type: "OperationFailed", message: "Clone cancelled" },
      }),
    );
    render(<CloneForm />);
    typeUrl("https://example.test/team/app.git");
    await screen.findByDisplayValue("/home/me/repo/app");
    fireEvent.click(screen.getByRole("button", { name: "Clone" }));
    await screen.findByRole("button", { name: "Cancel" });
    // Even while the files are written, which can take long with Git LFS.
    act(() =>
      useGitOpsStore.getState().updateCloneProgress({
        event: "checkout",
        data: { current: 1, total: 9, path: "" },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(await screen.findByLabelText("Repository URL")).toHaveValue(
      "https://example.test/team/app.git",
    );
    expect(useToastStore.getState().toasts.map((t) => t.message)).toEqual([
      "Clone cancelled",
    ]);
  });

  it("explains a failed clone in a sentence", async () => {
    mockCommands.cloneRepository.mockResolvedValue({
      status: "error",
      error: { type: "PathExists", message: "/home/me/repo/app" },
    });
    render(<CloneForm />);
    typeUrl("https://example.test/team/app.git");
    await screen.findByDisplayValue("/home/me/repo/app");
    fireEvent.click(screen.getByRole("button", { name: "Clone" }));

    await waitFor(() =>
      expect(useToastStore.getState().toasts[0]?.message).toBe(
        "Clone failed: Path '/home/me/repo/app' already exists",
      ),
    );
  });
});

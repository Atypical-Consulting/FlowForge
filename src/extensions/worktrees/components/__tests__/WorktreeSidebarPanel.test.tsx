import { act, fireEvent, render, screen } from "@testing-library/react";
import { useGitOpsStore } from "@/core/stores/domain/git-ops";
import {
  createBranchInfo,
  createWorktreeInfo,
  err,
  ok,
} from "@/core/test-utils/mocks/tauri-commands";
import { useToastStore } from "@/framework/stores/toast";

const mockCommands = vi.hoisted(() => ({
  listWorktrees: vi.fn(),
  listBranches: vi.fn(),
  getBranchesAheadBehind: vi.fn(async () => ({ status: "ok", data: {} })),
  createWorktree: vi.fn(),
  deleteWorktree: vi.fn(),
}));
vi.mock("../../../../bindings", () => ({ commands: mockCommands }));
const revealItemInDir = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir }));

import { WorktreeSidebarPanel } from "../WorktreeSidebarPanel";

async function renderPanel() {
  await act(async () => {
    render(<WorktreeSidebarPanel />);
  });
}
async function click(el: HTMLElement) {
  await act(async () => {
    fireEvent.click(el);
  });
}
const type = (el: HTMLElement, value: string) =>
  fireEvent.change(el, { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  useToastStore.getState().clearAll();
  mockCommands.listBranches.mockResolvedValue(
    ok([createBranchInfo({ name: "topic", isHead: false, isMerged: false })]),
  );
  mockCommands.listWorktrees.mockResolvedValue(
    ok([
      createWorktreeInfo({ name: "home", branch: "main", isMain: true }),
      createWorktreeInfo({ name: "wt", branch: "topic", isMain: false }),
    ]),
  );
});

describe("WorktreeSidebarPanel", () => {
  it("keeps the reason of a failure in the dialog, and the list behind it", async () => {
    mockCommands.createWorktree.mockResolvedValue(
      err({ type: "PathExists", message: "/tmp/x" }),
    );
    await renderPanel();
    await act(async () => {
      document.dispatchEvent(new CustomEvent("worktree:open-create-dialog"));
    });
    type(screen.getByLabelText("Worktree Name"), "x");
    type(screen.getByPlaceholderText("/path/to/worktree"), "/tmp/x");
    await click(screen.getByRole("button", { name: "Create" }));

    // What the file watcher does right after any change under .git
    await act(() => useGitOpsStore.getState().loadWorktrees());

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Path '/tmp/x' already exists",
    );
    expect(screen.getByText("wt")).toBeInTheDocument();
  });

  it("asks for a name before creating a new branch", async () => {
    await renderPanel();
    await act(async () => {
      document.dispatchEvent(new CustomEvent("worktree:open-create-dialog"));
    });
    type(screen.getByLabelText("Worktree Name"), "x");
    type(screen.getByPlaceholderText("/path/to/worktree"), "/tmp/x");
    await click(screen.getByLabelText("Create new branch"));
    expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();

    type(screen.getByPlaceholderText("new-branch-name"), "a b");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "cannot contain spaces",
    );
    expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();

    type(screen.getByPlaceholderText("new-branch-name"), "ok");
    expect(screen.getByRole("button", { name: "Create" })).toBeEnabled();
  });

  it("does not call a branch unmerged when its merge state is unknown", async () => {
    mockCommands.listBranches.mockResolvedValue(
      ok([createBranchInfo({ name: "topic", isHead: false, isMerged: null })]),
    );
    await act(() => useGitOpsStore.getState().loadBranches());
    await renderPanel();
    await click(screen.getByTitle("Delete worktree"));
    expect(screen.getByText(/Also delete branch/)).toHaveTextContent(
      "merge state unknown",
    );
  });

  it("reports a folder that cannot be shown in the file manager", async () => {
    revealItemInDir.mockRejectedValue(new Error("no such file"));
    await renderPanel();
    await click(screen.getAllByTitle("Open in file explorer")[1]);
    await vi.waitFor(() =>
      expect(useToastStore.getState().toasts.at(-1)?.message).toBe(
        "Could not open the folder: no such file",
      ),
    );
  });

  it("names every field of the create dialog for screen readers", async () => {
    await renderPanel();
    await act(async () => {
      document.dispatchEvent(new CustomEvent("worktree:open-create-dialog"));
    });
    for (const name of ["Directory", "Choose directory", "Branch"]) {
      expect(screen.getByLabelText(name)).toBeInTheDocument();
    }
    await click(screen.getByLabelText("Create new branch"));
    expect(screen.getByLabelText("New branch name")).toBeInTheDocument();
  });
});

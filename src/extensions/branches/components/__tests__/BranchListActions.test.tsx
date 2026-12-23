import { ConfirmDialogHost } from "../../../../core/components/ui/ConfirmDialogHost";
import { bulkDeleteBranches } from "../../../../core/lib/bulkBranchOps";
import { useGitOpsStore } from "../../../../core/stores/domain/git-ops";
import { usePreferencesStore } from "../../../../core/stores/domain/preferences";
import {
  act,
  createBranchInfo,
  createRepoStatus,
  fireEvent,
  render,
  screen,
} from "../../../../core/test-utils";
import { useToastStore } from "../../../../framework/stores/toast";
import { BranchList } from "../BranchList";

const mockCommands = vi.hoisted(() => ({
  listBranches: vi.fn(),
  listAllBranches: vi.fn(),
  deleteBranch: vi.fn(),
  checkoutRemoteBranch: vi.fn(),
  getRepositoryStatus: vi.fn(),
  batchDeleteBranches: vi.fn(),
  getMergeStatus: vi.fn(),
  mergeBranch: vi.fn(),
  getBranchesAheadBehind: vi.fn(),
  getRemotes: vi.fn(async () => ({ status: "ok", data: [] })),
}));

vi.mock("../../../../bindings", () => ({ commands: mockCommands }));

type Branch = ReturnType<typeof createBranchInfo>;

/** Render the panel for a repository holding exactly these branches. */
async function renderWith(branches: Branch[]) {
  const local = branches.filter((b) => !b.isRemote);
  mockCommands.listBranches.mockResolvedValue({ status: "ok", data: local });
  mockCommands.listAllBranches.mockResolvedValue({
    status: "ok",
    data: branches,
  });
  useGitOpsStore.setState({
    repoStatus: createRepoStatus({ repoPath: "/repo", branchName: "main" }),
    branchList: local,
    branchAllList: branches,
  });
  await act(async () => {
    render(
      <>
        <BranchList showCreateDialog={false} onCloseCreateDialog={() => {}} />
        <ConfirmDialogHost />
      </>,
    );
  });
}

async function click(el: HTMLElement) {
  await act(async () => {
    fireEvent.click(el);
  });
}

const showScope = (name: string) => click(screen.getByRole("radio", { name }));

const toasts = () => useToastStore.getState().toasts.map((t) => t.message);

const originTopic = createBranchInfo({
  name: "origin/topic",
  isHead: false,
  isRemote: true,
  isMerged: true,
});

const main = createBranchInfo({ name: "main", isHead: true });

beforeEach(() => {
  vi.clearAllMocks();
  mockCommands.getBranchesAheadBehind.mockResolvedValue({
    status: "ok",
    data: {},
  });
  usePreferencesStore.setState({
    metaScopePreference: {},
    metaPinnedBranches: {},
    metaRecentBranches: {},
  });
  useToastStore.getState().clearAll();
  mockCommands.getRepositoryStatus.mockResolvedValue({
    status: "ok",
    data: createRepoStatus({ repoPath: "/repo", branchName: "main" }),
  });
  mockCommands.deleteBranch.mockResolvedValue({ status: "ok", data: null });
});

describe("BranchList actions", () => {
  it("does not claim unmerged commits when the merge state is unknown", async () => {
    await renderWith([
      main,
      createBranchInfo({ name: "topic", isHead: false, isMerged: null }),
    ]);

    await click(screen.getByTitle("Delete branch"));

    const dialog = screen.getByRole("alertdialog");
    expect(dialog).not.toHaveTextContent("has unmerged commits");
    expect(dialog).toHaveTextContent(/could not tell whether/i);
  });

  it("knows of a merge made since the list was read", async () => {
    const topic = createBranchInfo({
      name: "topic",
      isHead: false,
      isMerged: false,
    });
    await renderWith([main, topic]);
    const merged = [main, { ...topic, isMerged: true }];
    mockCommands.listBranches.mockResolvedValue({ status: "ok", data: merged });
    mockCommands.listAllBranches.mockResolvedValue({
      status: "ok",
      data: merged,
    });

    await click(screen.getByTitle("Delete branch"));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(mockCommands.deleteBranch).toHaveBeenCalledWith("topic", false);
  });

  it("says once, in a message, why a branch was not deleted", async () => {
    await renderWith([
      main,
      { ...originTopic, name: "topic", isRemote: false },
    ]);
    mockCommands.deleteBranch.mockResolvedValue({
      status: "error",
      error: { type: "OperationFailed", message: "disk gone" },
    });

    await click(screen.getByTitle("Delete branch"));

    expect(toasts()).toEqual(["Could not delete topic: disk gone"]);
    // A banner would move the list, and go with the next reload.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says in words why a clean-up failed", async () => {
    mockCommands.batchDeleteBranches.mockResolvedValue({
      status: "error",
      error: { type: "OperationFailed", message: "disk gone" },
    });
    await expect(
      bulkDeleteBranches({ branchNames: ["topic"], force: false }),
    ).rejects.toThrow(/^disk gone$/);
  });

  it("offers no delete for remote branches, alone or in clean-up mode", async () => {
    await renderWith([main, originTopic]);
    await showScope("Remote");

    expect(screen.queryByTitle("Delete branch")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /clean up/i }),
    ).not.toBeInTheDocument();
  });

  it.each(["origin", "team/fork"])(
    "switches to a branch of the remote %s through a local one",
    async (remote) => {
      const remoteBranch = `${remote}/topic`;
      await renderWith([main, { ...originTopic, name: remoteBranch }]);
      mockCommands.checkoutRemoteBranch.mockImplementation(async () => {
        mockCommands.listBranches.mockResolvedValue({
          status: "ok",
          data: [createBranchInfo({ name: "topic", isHead: true })],
        });
        return { status: "ok", data: null };
      });
      await showScope("Remote");

      await click(screen.getByTitle("Switch to branch"));

      expect(mockCommands.checkoutRemoteBranch).toHaveBeenCalledWith(
        remoteBranch,
      );
      // The visit is remembered under the branch that is now checked out.
      expect(
        usePreferencesStore.getState().metaRecentBranches["/repo"]?.[0].name,
      ).toBe("topic");
    },
  );

  it("says unmerged branches are kept by a clean-up, and why", async () => {
    const reason = "Branch 'topic' is not fully merged";
    mockCommands.batchDeleteBranches.mockResolvedValue({
      status: "ok",
      data: {
        results: [{ name: "topic", deleted: false, error: reason }],
        totalDeleted: 0,
        totalFailed: 1,
      },
    });
    await renderWith([
      main,
      createBranchInfo({ name: "topic", isHead: false, isMerged: false }),
    ]);

    await click(screen.getByRole("button", { name: /clean up/i }));
    await click(screen.getByLabelText("Select topic"));
    await click(screen.getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).not.toHaveTextContent("will be lost");
    expect(dialog).toHaveTextContent("will be kept");

    await click(screen.getByRole("button", { name: "Delete 1" }));
    expect(toasts().join()).toContain(reason);
  });

  it("only deletes the selected branches the dialog lists", async () => {
    mockCommands.batchDeleteBranches.mockResolvedValue({
      status: "ok",
      data: { results: [], totalDeleted: 1, totalFailed: 0 },
    });
    await renderWith([
      main,
      createBranchInfo({ name: "hidden", isHead: false, isMerged: true }),
      createBranchInfo({ name: "seen", isHead: false, isMerged: true }),
    ]);
    act(() =>
      usePreferencesStore.setState({
        metaRecentBranches: { "/repo": [{ name: "seen", lastVisited: 1 }] },
      }),
    );

    await click(screen.getByRole("button", { name: /clean up/i }));
    await click(screen.getByRole("button", { name: "Select merged" }));
    await showScope("Recent"); // "hidden" is no longer on screen
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Delete" }));
    await click(screen.getByRole("button", { name: "Delete 1" }));

    expect(mockCommands.batchDeleteBranches).toHaveBeenCalledWith(
      ["seen"],
      false,
    );
  });

  it("pins exactly the branch that was pinned, local or remote", async () => {
    await renderWith([
      main,
      createBranchInfo({ name: "topic", isHead: false }),
      originTopic,
    ]);
    const pinned = () => screen.queryAllByTitle("Unpin branch").length;

    usePreferencesStore.setState({
      metaPinnedBranches: { "/repo": ["topic"] },
    });
    // Quick Access entry + the local row, not origin/topic as well.
    expect(await screen.findByText("(1)")).toBeInTheDocument();
    expect(pinned()).toBe(2);

    await act(async () =>
      usePreferencesStore.setState({
        metaPinnedBranches: { "/repo": ["origin/topic"] },
      }),
    );
    expect(screen.getByText("(1)")).toBeInTheDocument();
    expect(pinned()).toBe(1);
  });

  it("says why a sixth branch cannot be pinned", async () => {
    const pinned = ["a", "b", "c", "d", "e"];
    await renderWith([
      main,
      ...pinned.map((name) => createBranchInfo({ name, isHead: false })),
    ]);
    act(() =>
      usePreferencesStore.setState({ metaPinnedBranches: { "/repo": pinned } }),
    );

    await click(screen.getByTitle("Pin branch"));

    expect(toasts().join()).toMatch(/unpin/i);
  });

  it("asks again before merging a branch that was merged earlier", async () => {
    mockCommands.getMergeStatus.mockResolvedValue({
      status: "ok",
      data: { inProgress: false, conflictedFiles: [] },
    });
    mockCommands.mergeBranch.mockResolvedValue({
      status: "ok",
      data: {
        success: true,
        analysis: "fastForward",
        commitOid: null,
        fastForwarded: true,
        hasConflicts: false,
        conflictedFiles: [],
      },
    });
    await renderWith([
      main,
      createBranchInfo({ name: "topic", isHead: false }),
    ]);

    await click(screen.getByTitle("Merge into current branch"));
    await click(screen.getByRole("button", { name: "Merge" }));
    await click((await screen.findAllByRole("button", { name: "Close" }))[0]);
    await click(screen.getByTitle("Merge into current branch"));

    expect(screen.queryByText("Merge Result")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Merge" })).toBeInTheDocument();
  });

  it("refetches ahead/behind counts whenever the branches are reloaded", async () => {
    const counts = (ahead: number) => ({
      status: "ok",
      data: { main: { ahead, behind: 0 } },
    });
    mockCommands.getBranchesAheadBehind.mockResolvedValue(counts(2));
    await renderWith([main]);
    expect(screen.getByText("↑2")).toBeInTheDocument();

    mockCommands.getBranchesAheadBehind.mockResolvedValue(counts(0)); // pushed
    mockCommands.listAllBranches.mockResolvedValue({
      status: "ok",
      data: [{ ...main }],
    });
    await act(() => useGitOpsStore.getState().reloadBranchLists());

    expect(screen.queryByText("↑2")).not.toBeInTheDocument();
  });
});

import { ConfirmDialogHost } from "../../../../core/components/ui/ConfirmDialogHost";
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
import { BranchList } from "../BranchList";

const mockCommands = vi.hoisted(() => ({
  listBranches: vi.fn(),
  listAllBranches: vi.fn(),
  deleteBranch: vi.fn(),
  checkoutRemoteBranch: vi.fn(),
  getRepositoryStatus: vi.fn(),
  batchDeleteBranches: vi.fn(),
  getBranchAheadBehind: vi.fn(),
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

const originTopic = createBranchInfo({
  name: "origin/topic",
  isHead: false,
  isRemote: true,
  isMerged: true,
});

const main = createBranchInfo({ name: "main", isHead: true });

beforeEach(() => {
  vi.clearAllMocks();
  mockCommands.getBranchAheadBehind.mockResolvedValue({
    status: "ok",
    data: { ahead: 0, behind: 0 },
  });
  usePreferencesStore.setState({
    metaScopePreference: {},
    metaPinnedBranches: {},
    metaRecentBranches: {},
  });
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

  it("offers no delete for remote branches, alone or in clean-up mode", async () => {
    await renderWith([main, originTopic]);
    await showScope("Remote");

    expect(screen.queryByTitle("Delete branch")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /clean up/i }),
    ).not.toBeInTheDocument();
  });

  it("switches to a remote branch through a local tracking branch", async () => {
    mockCommands.checkoutRemoteBranch.mockResolvedValue({
      status: "ok",
      data: null,
    });
    await renderWith([main, originTopic]);
    await showScope("Remote");

    await click(screen.getByTitle("Switch to branch"));

    expect(mockCommands.checkoutRemoteBranch).toHaveBeenCalledWith(
      "origin/topic",
    );
    // The visit is remembered under the branch that is now checked out.
    expect(
      usePreferencesStore.getState().metaRecentBranches["/repo"]?.[0].name,
    ).toBe("topic");
  });
});

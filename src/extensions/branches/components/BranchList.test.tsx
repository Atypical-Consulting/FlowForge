import { useGitOpsStore } from "../../../core/stores/domain/git-ops";
import { usePreferencesStore } from "../../../core/stores/domain/preferences";
import {
  act,
  createBranchInfo,
  createRepoStatus,
  fireEvent,
  ok,
  render,
  screen,
  waitFor,
} from "../../../core/test-utils";

const mockCommands = vi.hoisted(() => ({
  listBranches: vi.fn(),
  listAllBranches: vi.fn(),
  getBranchesAheadBehind: vi.fn(async () => ({ status: "ok", data: {} })),
  getRemotes: vi.fn(),
}));
vi.mock("../../../bindings", () => ({ commands: mockCommands }));

import { BranchList } from "./BranchList";

// A button disabled between press and release swallows the click.
it("keeps the actions of a branch clickable while the list refreshes", async () => {
  const branches = [
    createBranchInfo({ name: "main", isHead: true }),
    createBranchInfo({ name: "topic", isHead: false }),
  ];
  mockCommands.listBranches.mockResolvedValue(ok(branches));
  mockCommands.listAllBranches.mockResolvedValue(ok(branches));
  mockCommands.getRemotes.mockResolvedValue(ok([]));
  useGitOpsStore.setState({
    repoStatus: createRepoStatus({ branchName: "main" }),
  });
  render(<BranchList showCreateDialog={false} onCloseCreateDialog={vi.fn()} />);
  const merge = await screen.findByTitle("Merge into current branch");

  mockCommands.listBranches.mockReturnValue(new Promise(() => {}));
  act(() => void useGitOpsStore.getState().loadBranches());

  expect(useGitOpsStore.getState().branchIsLoading).toBe(true);
  expect(merge).toBeEnabled();
});

it("pins a branch though the five pinned before are deleted", async () => {
  const branches = [
    createBranchInfo({ name: "main", isHead: true }),
    createBranchInfo({ name: "topic", isHead: false }),
  ];
  mockCommands.listBranches.mockResolvedValue(ok(branches));
  mockCommands.listAllBranches.mockResolvedValue(ok(branches));
  mockCommands.getRemotes.mockResolvedValue(ok([]));
  const repoStatus = createRepoStatus({ branchName: "main" });
  useGitOpsStore.setState({ repoStatus });
  render(<BranchList showCreateDialog={false} onCloseCreateDialog={vi.fn()} />);
  await screen.findByTitle("Merge into current branch");
  usePreferencesStore.setState({
    metaPinnedBranches: {
      [repoStatus.repoPath]: ["a", "b", "c", "d", "e"],
    },
  });

  fireEvent.click(screen.getAllByTitle("Pin branch").at(-1) as HTMLElement);

  await waitFor(() =>
    expect(
      usePreferencesStore.getState().metaPinnedBranches[repoStatus.repoPath],
    ).toEqual(["topic"]),
  );
});

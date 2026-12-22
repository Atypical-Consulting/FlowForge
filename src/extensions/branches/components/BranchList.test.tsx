import { useGitOpsStore } from "../../../core/stores/domain/git-ops";
import {
  act,
  createBranchInfo,
  createRepoStatus,
  ok,
  render,
  screen,
} from "../../../core/test-utils";

const mockCommands = vi.hoisted(() => ({
  listBranches: vi.fn(),
  listAllBranches: vi.fn(),
  getBranchesAheadBehind: vi.fn(async () => ({ status: "ok", data: {} })),
  getBranchAheadBehind: vi.fn(),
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
  mockCommands.getBranchAheadBehind.mockResolvedValue(
    ok({ ahead: 0, behind: 0 }),
  );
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

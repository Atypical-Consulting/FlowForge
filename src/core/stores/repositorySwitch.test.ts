import { getNavigationActor } from "@/framework/layout/navigation/context";
import { queryClient } from "../lib/queryClient";
import {
  createBranchInfo,
  createRepoStatus,
  createStashEntry,
  createTagInfo,
  createWorktreeInfo,
  ok,
} from "../test-utils/mocks/tauri-commands";
import { useGitOpsStore } from "./domain/git-ops";

const mockCommands = vi.hoisted(() => ({
  openRepository: vi.fn(),
  closeRepository: vi.fn(),
  getRepositoryStatus: vi.fn(),
  listBranches: vi.fn(),
  listAllBranches: vi.fn(),
  listTags: vi.fn(),
  listStashes: vi.fn(),
  listWorktrees: vi.fn(),
  getUndoInfo: vi.fn(),
  getGitflowStatus: vi.fn(),
}));
vi.mock("../../bindings", () => ({ commands: mockCommands }));

const store = () => useGitOpsStore.getState();
const statusOf = (repoPath: string) => ok(createRepoStatus({ repoPath }));

/** Every list command answers with one entry named after the repository. */
function backendHolds(name: string) {
  mockCommands.listBranches.mockResolvedValue(ok([createBranchInfo({ name })]));
  mockCommands.listAllBranches.mockResolvedValue(
    ok([createBranchInfo({ name })]),
  );
  mockCommands.listTags.mockResolvedValue(ok([createTagInfo({ name })]));
  mockCommands.listStashes.mockResolvedValue(
    ok([createStashEntry({ message: name })]),
  );
  mockCommands.listWorktrees.mockResolvedValue(
    ok([createWorktreeInfo({ name })]),
  );
}

const shown = () => [
  store().branchList[0]?.name,
  store().branchAllList[0]?.name,
  store().tagList[0]?.name,
  store().stashList[0]?.message,
  store().worktreeList[0]?.name,
];

const loadAll = () =>
  Promise.all([
    store().reloadBranchLists(),
    store().loadTags(),
    store().loadStashes(),
    store().loadWorktrees(),
  ]);

beforeEach(() => {
  queryClient.clear();
  mockCommands.closeRepository.mockResolvedValue(ok(null));
  mockCommands.getUndoInfo.mockResolvedValue(ok(null));
  mockCommands.getGitflowStatus.mockResolvedValue(ok(null));
  mockCommands.openRepository.mockImplementation(async (path: string) =>
    statusOf(path),
  );
});

it("replaces everything of the old repository when switching", async () => {
  backendHolds("a");
  await store().openRepository("/a");
  await loadAll();
  queryClient.setQueryData(["commitHistory"], ["commit of a"]);
  getNavigationActor().send({
    type: "PUSH_BLADE",
    bladeType: "commit-details",
    title: "Commit",
    props: { oid: "a" },
  } as never);

  backendHolds("b");
  await store().openRepository("/b"); // e.g. "Switch to this worktree"

  await vi.waitFor(() => expect(shown()).toEqual(Array(5).fill("b")));
  expect(queryClient.getQueryData(["commitHistory"])).toBeUndefined();
  expect(getNavigationActor().getSnapshot().context.bladeStack).toHaveLength(1);
});

it("forgets cached history when a repository is opened after closing another", async () => {
  await store().openRepository("/a");
  queryClient.setQueryData(["commitHistory"], ["commit of a"]);
  await store().closeRepository();
  await store().openRepository("/b");
  expect(queryClient.getQueryData(["commitHistory"])).toBeUndefined();
});

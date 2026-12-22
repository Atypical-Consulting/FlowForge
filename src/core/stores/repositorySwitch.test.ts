import { getNavigationActor } from "@/framework/layout/navigation/context";
import { useConfirmStore } from "@/framework/stores/confirm";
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
  getBranchAheadBehind: vi.fn(async () => ({
    status: "ok",
    data: { ahead: 0, behind: 0, upstream: "origin/main" },
  })),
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

it("ends on the repository opened last, however the backend is scheduled", async () => {
  backendHolds("x");
  await store().openRepository("/start");
  // Like the real one: the switch happens some time after the call, and the
  // first call takes the longest.
  let backendOn = "";
  let delay = 30;
  mockCommands.openRepository.mockImplementation(async (path: string) => {
    delay -= 10;
    await new Promise((resolve) => setTimeout(resolve, delay));
    backendOn = path;
    return statusOf(path);
  });

  await Promise.all(["/a", "/b", "/c"].map((p) => store().openRepository(p)));

  expect(store().repoStatus?.repoPath).toBe("/c");
  expect(backendOn).toBe("/c");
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

/** Answers of the backend that arrive only when `release` is called. */
function holdBack() {
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  return { gate, release };
}

it("ignores lists of the old repository that arrive after the switch", async () => {
  backendHolds("a");
  await store().openRepository("/a");
  const { gate, release } = holdBack();
  for (const name of [
    "listBranches",
    "listAllBranches",
    "listTags",
    "listStashes",
    "listWorktrees",
  ] as const) {
    const late = mockCommands[name]();
    mockCommands[name].mockImplementationOnce(() => gate.then(() => late));
  }
  const loading = loadAll();

  mockCommands.getUndoInfo.mockImplementationOnce(async () => {
    await gate;
    return ok({ canUndo: true });
  });
  mockCommands.getGitflowStatus.mockImplementationOnce(async () => {
    await gate;
    return ok({ currentBranch: "a" });
  });
  const loadingRest = [store().loadUndoInfo(), store().refreshGitflow()];

  backendHolds("b");
  await store().openRepository("/b");
  await vi.waitFor(() => expect(shown()).toEqual(Array(5).fill("b")));
  release();
  await Promise.all([loading, ...loadingRest]);
  expect(store().undoInfo).toBeNull();
  expect(store().gitflowStatus).toBeNull();

  expect(shown()).toEqual(Array(5).fill("b"));
});

it("does not reopen a closed repository when its status arrives late", async () => {
  await store().openRepository("/a");
  const { gate, release } = holdBack();
  mockCommands.getRepositoryStatus.mockImplementation(async () => {
    await gate;
    return ok(createRepoStatus({ repoPath: "/a", isDirty: true }));
  });
  const refreshing = store().refreshRepoStatus();
  await store().closeRepository();
  release();
  await refreshing;
  expect(store().repoStatus).toBeNull();
});

describe("with unsaved input", () => {
  const dirty = () => getNavigationActor().getSnapshot().context.dirtyBladeIds;

  beforeEach(async () => {
    await store().openRepository("/a");
    mockCommands.openRepository.mockClear();
    mockCommands.closeRepository.mockClear();
    getNavigationActor().send({ type: "MARK_DIRTY", bladeId: "message" });
  });
  afterEach(() => {
    getNavigationActor().send({ type: "MARK_CLEAN", bladeId: "message" });
  });

  it("asks before leaving the repository, and stays when told to", async () => {
    const switching = store().openRepository("/b");
    expect(useConfirmStore.getState().pending).not.toBeNull();
    useConfirmStore.getState().settle(false);
    expect(await switching).toBe(false);

    const closing = store().closeRepository();
    useConfirmStore.getState().settle(false);
    await closing;

    expect(mockCommands.openRepository).not.toHaveBeenCalled();
    expect(mockCommands.closeRepository).not.toHaveBeenCalled();
    expect(store().repoStatus?.repoPath).toBe("/a");
    expect(dirty()).toEqual({ message: true });
  });

  it("switches once the user accepts to lose it", async () => {
    const switching = store().openRepository("/b");
    useConfirmStore.getState().settle(true);
    expect(await switching).toBe(true);
    expect(store().repoStatus?.repoPath).toBe("/b");
    expect(getNavigationActor().getSnapshot().value).toBe("navigating");
    expect(dirty()).toEqual({});
  });
});

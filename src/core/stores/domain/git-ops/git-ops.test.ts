import { useToastStore } from "@/framework/stores/toast";
import type { CommitGraph } from "../../../../bindings";
import {
  createBranchInfo,
  createCommitGraph,
  createCommitSummary,
  createStashEntry,
  createTagInfo,
  err,
  ok,
} from "../../../test-utils/mocks/tauri-commands";
import { useGitOpsStore } from "./index";

const mockCommands = vi.hoisted(() => ({
  listBranches: vi.fn(),
  getRemotes: vi.fn(),
  getBranchesAheadBehind: vi.fn(async () => ({ status: "ok", data: {} })),
  listAllBranches: vi.fn(),
  createBranch: vi.fn(),
  checkoutBranch: vi.fn(),
  checkoutRemoteBranch: vi.fn(),
  deleteBranch: vi.fn(),
  mergeBranch: vi.fn(),
  abortMerge: vi.fn(),
  listTags: vi.fn(),
  deleteTag: vi.fn(),
  listStashes: vi.fn(),
  stashSave: vi.fn(),
  stashApply: vi.fn(),
  stashPop: vi.fn(),
  stashDrop: vi.fn(),
  openRepository: vi.fn(),
  getRepositoryStatus: vi.fn(),
  closeRepository: vi.fn(),
  listWorktrees: vi.fn(),
  createWorktree: vi.fn(),
  deleteWorktree: vi.fn(),
  getGitflowStatus: vi.fn(),
  initGitflow: vi.fn(),
  startFeature: vi.fn(),
  finishFeature: vi.fn(),
  startRelease: vi.fn(),
  finishRelease: vi.fn(),
  startHotfix: vi.fn(),
  finishHotfix: vi.fn(),
  abortGitflow: vi.fn(),
  getUndoInfo: vi.fn(),
  undoLastOperation: vi.fn(),
  getCommitGraph: vi.fn(),
  cloneRepository: vi.fn(),
}));

vi.mock("../../../../bindings", () => ({ commands: mockCommands }));

vi.mock("../../../machines/navigation/context", () => ({
  getNavigationActor: () => ({ send: vi.fn() }),
}));

vi.mock("../../toast", () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

describe("useGitOpsStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCommands.listBranches.mockResolvedValue(ok([]));
    mockCommands.listAllBranches.mockResolvedValue(ok([]));
    mockCommands.listTags.mockResolvedValue(ok([]));
    mockCommands.listStashes.mockResolvedValue(ok([]));
  });

  describe("Store composition", () => {
    it("has all slice state keys in initial state", () => {
      const state = useGitOpsStore.getState();

      // Repository slice
      expect(state).toHaveProperty("repoStatus");
      // Branch slice
      expect(state).toHaveProperty("branchList");
      // Tag slice
      expect(state).toHaveProperty("tagList");
      // Stash slice
      expect(state).toHaveProperty("stashList");
      // Worktree slice
      expect(state).toHaveProperty("worktreeList");
      // Gitflow slice
      expect(state).toHaveProperty("gitflowStatus");
      // Undo slice
      expect(state).toHaveProperty("undoInfo");
      // Topology slice
      expect(state).toHaveProperty("graphCommits");
      // Clone slice
      expect(state).toHaveProperty("cloneIsCloning");
    });

    it("all initial state values are defaults", () => {
      const state = useGitOpsStore.getState();

      expect(state.repoStatus).toBeNull();
      expect(state.branchList).toEqual([]);
      expect(state.tagList).toEqual([]);
      expect(state.stashList).toEqual([]);
      expect(state.worktreeList).toEqual([]);
      expect(state.gitflowStatus).toBeNull();
      expect(state.undoInfo).toBeNull();
      expect(state.graphCommits).toEqual([]);
      expect(state.graphHeads).toBeNull();
      expect(state.cloneIsCloning).toBe(false);
      expect(state.cloneProgress).toBeNull();
      expect(state.cloneError).toBeNull();
    });
  });

  describe("Branches slice", () => {
    it("loadBranches sets branchList on success", async () => {
      const branch = createBranchInfo({ name: "main" });
      mockCommands.listBranches.mockResolvedValueOnce(ok([branch]));

      await useGitOpsStore.getState().loadBranches();

      const state = useGitOpsStore.getState();
      expect(state.branchList).toHaveLength(1);
      expect(state.branchList[0].name).toBe("main");
      expect(state.branchIsLoading).toBe(false);
    });

    it.each([
      ["an upstream", { upstream: "origin/main" }, [], true],
      ["no upstream but a remote", {}, [{ name: "origin", url: "" }], true],
      ["no remote", {}, [], false],
    ])(
      "loadBranches compares the current branch: %s",
      async (_, extra, remotes, kept) => {
        const sync = { ahead: 1, behind: 2, ...extra };
        mockCommands.listBranches.mockResolvedValueOnce(
          ok([createBranchInfo()]),
        );
        mockCommands.getBranchesAheadBehind.mockResolvedValueOnce(
          ok({ main: sync }) as never,
        );
        mockCommands.getRemotes.mockResolvedValue(ok(remotes));

        await useGitOpsStore.getState().loadBranches();

        expect(useGitOpsStore.getState().branchSync).toEqual(
          kept ? sync : null,
        );
      },
    );

    it("loadBranches sets error on failure", async () => {
      mockCommands.listBranches.mockResolvedValueOnce(
        err({ type: "NotARepository", message: "Not a git repository" }),
      );

      await useGitOpsStore.getState().loadBranches();

      const state = useGitOpsStore.getState();
      expect(state.branchError).toBeTruthy();
      expect(state.branchIsLoading).toBe(false);
    });

    it("createBranch returns branch info on success", async () => {
      const newBranch = createBranchInfo({ name: "feature/test" });
      mockCommands.createBranch.mockResolvedValueOnce(ok(newBranch));
      mockCommands.listBranches.mockResolvedValueOnce(ok([newBranch]));

      const result = await useGitOpsStore
        .getState()
        .createBranch("feature/test", true);

      expect(result).not.toBeNull();
      expect(result?.name).toBe("feature/test");
    });

    // Regression: the sidebar renders `branchAllList` (listAllBranches) while
    // the header/count badge use `branchList` (listBranches). Every branch
    // mutation must refresh both, or the sidebar list goes stale.
    describe("branch mutations refresh both branch lists", () => {
      const develop = createBranchInfo({ name: "develop", isHead: true });
      const feature = createBranchInfo({
        name: "feature/ui-test",
        isHead: false,
      });

      beforeEach(() => {
        useGitOpsStore.setState({
          branchList: [develop],
          branchAllList: [develop],
        });
      });

      function mockListsAfterMutation(local: (typeof develop)[], all = local) {
        mockCommands.listBranches.mockResolvedValueOnce(ok(local));
        mockCommands.listAllBranches.mockResolvedValueOnce(ok(all));
      }

      it("createBranch(name, true) reloads both lists and marks the new branch HEAD", async () => {
        const newHead = { ...feature, isHead: true };
        const oldHead = { ...develop, isHead: false };
        mockCommands.createBranch.mockResolvedValueOnce(ok(newHead));
        mockListsAfterMutation([oldHead, newHead]);

        const result = await useGitOpsStore
          .getState()
          .createBranch("feature/ui-test", true);

        expect(result?.name).toBe("feature/ui-test");
        expect(mockCommands.listBranches).toHaveBeenCalledTimes(1);
        expect(mockCommands.listAllBranches).toHaveBeenCalledWith(true);

        const state = useGitOpsStore.getState();
        expect(state.branchList.map((b) => b.name)).toContain(
          "feature/ui-test",
        );
        expect(state.branchAllList.map((b) => b.name)).toContain(
          "feature/ui-test",
        );
        expect(state.branchAllList.find((b) => b.isHead)?.name).toBe(
          "feature/ui-test",
        );
        expect(state.branchIsLoading).toBe(false);
      });

      it("createBranch(name, false) reloads both lists without moving HEAD", async () => {
        mockCommands.createBranch.mockResolvedValueOnce(ok(feature));
        mockListsAfterMutation([develop, feature]);

        await useGitOpsStore.getState().createBranch("feature/ui-test", false);

        expect(mockCommands.listAllBranches).toHaveBeenCalledWith(true);
        const state = useGitOpsStore.getState();
        expect(state.branchAllList.map((b) => b.name)).toEqual([
          "develop",
          "feature/ui-test",
        ]);
        expect(state.branchAllList.find((b) => b.isHead)?.name).toBe("develop");
      });

      it("checkoutBranch reloads both lists and moves HEAD in branchAllList", async () => {
        useGitOpsStore.setState({
          branchList: [develop, feature],
          branchAllList: [develop, feature],
        });
        mockCommands.checkoutBranch.mockResolvedValueOnce(ok(null));
        mockListsAfterMutation([
          { ...develop, isHead: false },
          { ...feature, isHead: true },
        ]);

        const success = await useGitOpsStore
          .getState()
          .checkoutBranch("feature/ui-test");

        expect(success).toBe(true);
        expect(mockCommands.listBranches).toHaveBeenCalledTimes(1);
        expect(mockCommands.listAllBranches).toHaveBeenCalledWith(true);
        const state = useGitOpsStore.getState();
        expect(state.branchList.find((b) => b.isHead)?.name).toBe(
          "feature/ui-test",
        );
        expect(state.branchAllList.find((b) => b.isHead)?.name).toBe(
          "feature/ui-test",
        );
      });

      it("checkoutRemoteBranch reloads both lists", async () => {
        mockCommands.checkoutRemoteBranch.mockResolvedValueOnce(ok(null));
        mockListsAfterMutation([
          { ...develop, isHead: false },
          { ...feature, isHead: true },
        ]);

        const success = await useGitOpsStore
          .getState()
          .checkoutRemoteBranch("origin/feature/ui-test");

        expect(success).toBe(true);
        expect(mockCommands.listBranches).toHaveBeenCalledTimes(1);
        expect(mockCommands.listAllBranches).toHaveBeenCalledWith(true);
        expect(
          useGitOpsStore.getState().branchAllList.find((b) => b.isHead)?.name,
        ).toBe("feature/ui-test");
      });

      it("deleteBranch reloads both lists and drops the branch from branchAllList", async () => {
        useGitOpsStore.setState({
          branchList: [develop, feature],
          branchAllList: [develop, feature],
        });
        mockCommands.deleteBranch.mockResolvedValueOnce(ok(null));
        mockListsAfterMutation([develop]);

        const success = await useGitOpsStore
          .getState()
          .deleteBranch("feature/ui-test", false);

        expect(success).toBe(true);
        expect(mockCommands.listBranches).toHaveBeenCalledTimes(1);
        expect(mockCommands.listAllBranches).toHaveBeenCalledWith(true);
        const state = useGitOpsStore.getState();
        expect(state.branchList.map((b) => b.name)).toEqual(["develop"]);
        expect(state.branchAllList.map((b) => b.name)).toEqual(["develop"]);
      });

      it("does not reload either list when the mutation fails", async () => {
        mockCommands.createBranch.mockResolvedValueOnce(
          err({ type: "BranchAlreadyExists", message: "already exists" }),
        );

        const result = await useGitOpsStore
          .getState()
          .createBranch("develop", true);

        expect(result).toBeNull();
        expect(mockCommands.listBranches).not.toHaveBeenCalled();
        expect(mockCommands.listAllBranches).not.toHaveBeenCalled();
        expect(useGitOpsStore.getState().branchMutationError).toBeTruthy();
      });
    });

    it("createBranch failure sets a descriptive mutation error", async () => {
      mockCommands.createBranch.mockResolvedValueOnce(
        err({ type: "BranchAlreadyExists", message: "main" }),
      );

      const result = await useGitOpsStore.getState().createBranch("main", true);

      const state = useGitOpsStore.getState();
      expect(result).toBeNull();
      expect(state.branchIsLoading).toBe(false);
      // The banner of the list is for the list: it moves what is below it.
      expect(state.branchError).toBeNull();
      expect(state.branchMutationError).toBe(
        "A branch named 'main' already exists",
      );
    });

    it("keeps the mutation error across branch list reloads", async () => {
      mockCommands.createBranch.mockResolvedValueOnce(
        err({ type: "InvalidBranchName", message: "bad..name" }),
      );
      mockCommands.listBranches.mockResolvedValue(ok([]));
      mockCommands.listAllBranches.mockResolvedValue(ok([]));

      await useGitOpsStore.getState().createBranch("bad..name", false);
      // What the file watcher / other panels do at any moment
      await useGitOpsStore.getState().loadBranches();
      await useGitOpsStore.getState().loadAllBranches(true);

      const state = useGitOpsStore.getState();
      expect(state.branchError).toBeNull();
      expect(state.branchMutationError).toBe(
        "'bad..name' is not a valid branch name",
      );
    });

    it("clears the mutation error when a new mutation starts or on clear", async () => {
      mockCommands.createBranch.mockResolvedValueOnce(
        err({ type: "BranchAlreadyExists", message: "main" }),
      );
      await useGitOpsStore.getState().createBranch("main", true);
      expect(useGitOpsStore.getState().branchMutationError).not.toBeNull();

      useGitOpsStore.getState().clearBranchMutationError();
      expect(useGitOpsStore.getState().branchMutationError).toBeNull();

      mockCommands.deleteBranch.mockResolvedValueOnce(
        err({ type: "CannotDeleteCurrentBranch" }),
      );
      await useGitOpsStore.getState().deleteBranch("main", false);
      expect(useGitOpsStore.getState().branchMutationError).toBe(
        "The currently checked-out branch cannot be deleted",
      );

      useGitOpsStore.getState().clearBranchError();
      const state = useGitOpsStore.getState();
      expect(state.branchError).toBeNull();
      expect(state.branchMutationError).toBeNull();
    });
  });

  describe("Tags slice", () => {
    it("loadTags sets tagList on success", async () => {
      const tag = createTagInfo({ name: "v1.0.0" });
      mockCommands.listTags.mockResolvedValueOnce(ok([tag]));

      await useGitOpsStore.getState().loadTags();

      const state = useGitOpsStore.getState();
      expect(state.tagList).toHaveLength(1);
      expect(state.tagList[0].name).toBe("v1.0.0");
      expect(state.tagIsLoading).toBe(false);
    });

    it("loadTags sets error on failure", async () => {
      mockCommands.listTags.mockResolvedValueOnce(
        err({ type: "NotARepository", message: "Not a git repository" }),
      );

      await useGitOpsStore.getState().loadTags();

      const state = useGitOpsStore.getState();
      expect(state.tagError).toBeTruthy();
      expect(state.tagIsLoading).toBe(false);
    });

    it("clearTagError resets error to null", async () => {
      mockCommands.listTags.mockResolvedValueOnce(
        err({ type: "NotARepository", message: "Error" }),
      );
      await useGitOpsStore.getState().loadTags();
      expect(useGitOpsStore.getState().tagError).toBeTruthy();

      useGitOpsStore.getState().clearTagError();
      expect(useGitOpsStore.getState().tagError).toBeNull();
    });
  });

  describe("Stash slice", () => {
    it("loadStashes sets stashList on success", async () => {
      const stash = createStashEntry({ index: 0, message: "WIP" });
      mockCommands.listStashes.mockResolvedValueOnce(ok([stash]));

      await useGitOpsStore.getState().loadStashes();

      const state = useGitOpsStore.getState();
      expect(state.stashList).toHaveLength(1);
      expect(state.stashList[0].message).toBe("WIP");
      expect(state.stashIsLoading).toBe(false);
    });

    it("saveStash returns true on success", async () => {
      mockCommands.stashSave.mockResolvedValueOnce(ok("stash@{0}"));
      mockCommands.listStashes.mockResolvedValueOnce(ok([]));

      const result = await useGitOpsStore
        .getState()
        .saveStash("test stash", false);

      expect(result).toBe(true);
      expect(mockCommands.stashSave).toHaveBeenCalledWith("test stash", false);
    });

    it("saveStash returns false and sets error on failure", async () => {
      mockCommands.stashSave.mockResolvedValueOnce(
        err({ type: "NothingToStash" }),
      );

      const result = await useGitOpsStore.getState().saveStash("test", true);

      expect(result).toBe(false);
      const state = useGitOpsStore.getState();
      expect(state.stashError).toBeTruthy();
      expect(state.stashIsLoading).toBe(false);
    });
  });

  it("a refresh keeps the error of an action that followed a failed load", async () => {
    const failed = err({ type: "OperationFailed", message: "disk" });
    const refused = err({ type: "OperationFailed", message: "refused" });
    const store = useGitOpsStore.getState();
    mockCommands.listStashes.mockResolvedValueOnce(failed);
    mockCommands.listTags.mockResolvedValueOnce(failed);
    await Promise.all([store.loadStashes(), store.loadTags()]);
    mockCommands.stashApply.mockResolvedValueOnce(refused);
    mockCommands.deleteTag.mockResolvedValueOnce(refused);
    await store.applyStash("a");
    await store.deleteTag("v1");
    mockCommands.listStashes.mockResolvedValueOnce(ok([]));
    mockCommands.listTags.mockResolvedValueOnce(ok([]));
    await Promise.all([store.loadStashes(), store.loadTags()]);
    const { stashError, tagError } = useGitOpsStore.getState();
    expect([stashError, tagError]).toEqual([
      expect.stringContaining("refused"),
      expect.stringContaining("refused"),
    ]);
  });

  describe("Clone slice", () => {
    it("startClone sets isCloning", () => {
      useGitOpsStore.getState().startClone();

      const state = useGitOpsStore.getState();
      expect(state.cloneIsCloning).toBe(true);
      expect(state.cloneProgress).toBeNull();
      expect(state.cloneError).toBeNull();
    });

    it("updateCloneProgress sets progress", () => {
      useGitOpsStore.getState().startClone();

      const progress = {
        event: "receiving" as const,
        data: { received: 10, total: 100, bytes: 1024 },
      };
      useGitOpsStore.getState().updateCloneProgress(progress);

      const state = useGitOpsStore.getState();
      expect(state.cloneProgress).toEqual(progress);
    });

    it("resetClone clears all clone state", () => {
      // Set some clone state first
      useGitOpsStore.getState().startClone();
      useGitOpsStore.getState().updateCloneProgress({
        event: "receiving" as const,
        data: { received: 50, total: 100, bytes: 2048 },
      });

      useGitOpsStore.getState().resetClone();

      const state = useGitOpsStore.getState();
      expect(state.cloneIsCloning).toBe(false);
      expect(state.cloneProgress).toBeNull();
      expect(state.cloneError).toBeNull();
    });
  });

  describe("Topology slice", () => {
    it("selectCommit sets topologySelectedCommit", () => {
      useGitOpsStore.getState().selectCommit("abc1234");

      expect(useGitOpsStore.getState().topologySelectedCommit).toBe("abc1234");

      useGitOpsStore.getState().selectCommit(null);
      expect(useGitOpsStore.getState().topologySelectedCommit).toBeNull();
    });

    it("resetTopology clears all topology state", () => {
      // Set some topology state first
      useGitOpsStore.getState().selectCommit("abc1234");

      useGitOpsStore.getState().resetTopology();

      const state = useGitOpsStore.getState();
      expect(state.graphCommits).toEqual([]);
      expect(state.graphHeads).toBeNull();
      expect(state.topologySelectedCommit).toBeNull();
      expect(state.topologyIsLoading).toBe(false);
      expect(state.topologyError).toBeNull();
      expect(state.topologyMoreFailed).toBe(false);
    });

    const makeCommits = (count: number, prefix: string) =>
      Array.from({ length: count }, (_, i) =>
        createCommitSummary({ oid: `${prefix}${i}` }),
      );
    const page = (
      commits: ReturnType<typeof makeCommits>,
      overrides: Partial<CommitGraph> = {},
    ) => ok(createCommitGraph({ commits, total: 5000, ...overrides }));
    /** A backend that has `commits`, at `version`. */
    const serve = (commits: ReturnType<typeof makeCommits>, version: string) =>
      mockCommands.getCommitGraph.mockImplementation(
        async (limit: number, offset: number) =>
          page(commits.slice(offset, offset + limit), {
            version,
            total: commits.length,
          }),
      );

    // A promise whose resolution we control, to interleave async loads.
    const deferred = <T>() => {
      let resolve!: (v: T) => void;
      const promise = new Promise<T>((r) => {
        resolve = r;
      });
      return { promise, resolve };
    };
    const store = () => useGitOpsStore.getState();

    beforeEach(() => {
      mockCommands.getCommitGraph.mockReset();
      store().resetTopology();
    });

    it("loadMore discards its page when a refresh (loadGraph) interleaves", async () => {
      mockCommands.getCommitGraph.mockResolvedValueOnce(
        page(makeCommits(100, "init")),
      );
      await store().loadGraph();

      // loadMore's fetch is held open while a refresh resolves first.
      const more = deferred<ReturnType<typeof page>>();
      mockCommands.getCommitGraph
        .mockReturnValueOnce(more.promise)
        .mockResolvedValueOnce(
          page(makeCommits(100, "fresh"), { version: "2" }),
        );
      const loadMorePromise = store().loadMore();
      await store().loadGraph();

      more.resolve(page(makeCommits(50, "stale")));
      await loadMorePromise;

      expect(store().graphCommits).toHaveLength(100); // not 150
      expect(store().graphCommits[0].oid).toBe("fresh0");
    });

    it("loadGraph discards its result when resetTopology interleaves", async () => {
      const slow = deferred<ReturnType<typeof page>>();
      mockCommands.getCommitGraph.mockReturnValueOnce(slow.promise);
      const loadPromise = store().loadGraph();
      store().resetTopology(); // a switch to another repository

      slow.resolve(page(makeCommits(100, "stale")));
      await loadPromise;

      expect(store().graphCommits).toEqual([]);
      expect(store().graphHeads).toBeNull();
    });

    it("shows the history although files keep changing while it loads", async () => {
      const slow = deferred<ReturnType<typeof page>>();
      const next = deferred<ReturnType<typeof page>>();
      mockCommands.getCommitGraph
        .mockReturnValueOnce(slow.promise)
        .mockReturnValueOnce(next.promise);
      store().loadGraph();
      store().loadGraph(); // a file changed
      const last = store().loadGraph(); // and another
      expect(mockCommands.getCommitGraph).toHaveBeenCalledTimes(1);

      slow.resolve(page(makeCommits(3, "c")));
      await vi.waitFor(() => expect(store().graphCommits).toHaveLength(3));

      // A commit may have been made meanwhile: looked at once more, only once.
      next.resolve(page(makeCommits(4, "d"), { version: "2" }));
      await last;
      expect(store().graphCommits).toHaveLength(4);
      expect(mockCommands.getCommitGraph).toHaveBeenCalledTimes(2);
    });

    it("a reload keeps the pages already loaded, and all of it when nothing moved", async () => {
      serve(makeCommits(1300, "c"), "1");
      await store().loadGraph();
      await store().loadMore();
      const before = store();
      expect(before.graphCommits).toHaveLength(1000);

      await store().loadGraph();
      // The very same objects: nothing is laid out or drawn again.
      expect(store().graphCommits).toBe(before.graphCommits);
      expect(store().graphHeads).toBe(before.graphHeads);

      serve([...makeCommits(1, "new"), ...makeCommits(1300, "c")], "2");
      await store().loadGraph();
      const oids = store().graphCommits.map((c) => c.oid);
      expect(oids).toHaveLength(1000);
      expect(new Set(oids).size).toBe(1000);
      expect(oids[0]).toBe("new0");
    });

    it("starts again when a branch moves between two pages", async () => {
      serve(makeCommits(1300, "old"), "1");
      await store().loadGraph();
      serve(makeCommits(1300, "new"), "2");

      await store().loadMore();

      const oids = store().graphCommits.map((c) => c.oid);
      expect(oids.every((oid) => oid.startsWith("new"))).toBe(true);
      expect(store().graphHeads?.version).toBe("2");
      expect(store().topologyIsLoading).toBe(false);
    });

    it("another scope starts from its first page", async () => {
      serve(makeCommits(1300, "all"), "1");
      await store().loadGraph("all");
      await store().loadMore();
      serve(makeCommits(700, "head"), "2");

      await store().loadGraph("head");

      expect(mockCommands.getCommitGraph).toHaveBeenLastCalledWith(
        500,
        0,
        "head",
      );
      expect(store().graphScope).toBe("head");
      expect(store().graphCommits).toHaveLength(500);
    });

    it("a failed refresh keeps the commits already shown", async () => {
      mockCommands.getCommitGraph.mockResolvedValueOnce(
        page(makeCommits(3, "c")),
      );
      await store().loadGraph();
      mockCommands.getCommitGraph.mockResolvedValueOnce(
        err({ type: "Internal", message: "disk gone" }),
      );

      await store().loadGraph();

      expect(store().topologyError).toBeNull();
      expect(store().graphCommits).toHaveLength(3);
      expect(useToastStore.getState().toasts.at(-1)?.message).toBe(
        "Could not refresh the graph: disk gone",
      );
    });

    it("a failed page keeps the commits already shown, and is not asked for again by itself", async () => {
      mockCommands.getCommitGraph.mockResolvedValueOnce(
        page(makeCommits(100, "c")),
      );
      await store().loadGraph();
      mockCommands.getCommitGraph.mockResolvedValueOnce(
        err({ type: "Internal", message: "disk gone" }),
      );

      await store().loadMore();

      expect(store().topologyError).toBeNull(); // would replace the graph
      expect(store().topologyMoreFailed).toBe(true);
      expect(store().graphCommits).toHaveLength(100);
      expect(store().topologyIsLoading).toBe(false);
      expect(useToastStore.getState().toasts.map((t) => t.message)).toEqual([
        "Could not load more commits: disk gone",
      ]);
    });
  });

  it.each([
    ["loadBranches", "listBranches", "branchList"],
    ["loadTags", "listTags", "tagList"],
    ["loadStashes", "listStashes", "stashList"],
    ["loadWorktrees", "listWorktrees", "worktreeList"],
    ["refreshGitflow", "getGitflowStatus", "gitflowStatus"],
    ["loadUndoInfo", "getUndoInfo", "undoInfo"],
    ["refreshRepoStatus", "getRepositoryStatus", "repoStatus"],
  ] as const)(
    "%s keeps the newest reply, whatever the order",
    async (load, command, field) => {
      // Read as a list by some, as an object by others.
      const reply = (age: string) =>
        Object.assign([age] as unknown[], { repoPath: "/a", age });
      const older = reply("older");
      const newer = reply("newer");
      useGitOpsStore.setState({ repoStatus: { repoPath: "/a" } as never });
      let answerFirst = (_: unknown) => {};
      mockCommands[command]
        .mockReturnValueOnce(new Promise((r) => (answerFirst = r)))
        .mockResolvedValueOnce(ok(newer));

      const first = useGitOpsStore.getState()[load]();
      await useGitOpsStore.getState()[load]();
      answerFirst(ok(older));
      await first;

      expect(useGitOpsStore.getState()[field]).toEqual(newer);
    },
  );

  it("takes back the offer to push when another repository opens", async () => {
    useGitOpsStore.setState({ repoStatus: { repoPath: "/a" } as never });
    mockCommands.openRepository.mockResolvedValue(ok({ repoPath: "/b" }));
    const onClick = vi.fn();
    useToastStore.setState({ toasts: [] });
    const { addToast } = useToastStore.getState();
    addToast({ type: "success", message: "Committed" });
    addToast({
      type: "success",
      message: "Committed",
      action: { label: "Push now", onClick },
    });

    await useGitOpsStore.getState().openRepository("/b");

    expect(useToastStore.getState().toasts).toHaveLength(1);
    expect(useToastStore.getState().toasts[0].action).toBeUndefined();
  });

  it.each([
    ["deleteBranch", "deleteBranch"],
    ["checkoutBranch", "checkoutBranch"],
    ["createBranch", "createBranch"],
    ["deleteTag", "deleteTag"],
    ["dropStash", "stashDrop"],
    ["saveStash", "stashSave"],
    ["deleteWorktree", "deleteWorktree"],
    ["initGitflow", "initGitflow"],
  ] as const)(
    "a late failure of %s does not appear as one of the new repository",
    async (mutate, command) => {
      useGitOpsStore.setState({
        ...useGitOpsStore.getInitialState(),
        repoStatus: { repoPath: "/a", repoName: "a" } as never,
      });
      useToastStore.setState({ toasts: [] });
      mockCommands[command].mockImplementation(async () => {
        useGitOpsStore.setState({ repoStatus: { repoPath: "/b" } as never });
        return err({ type: "OperationFailed", message: "locked" });
      });

      const run = useGitOpsStore.getState()[mutate] as (
        ...args: unknown[]
      ) => Promise<unknown>;
      expect(await run("x", false)).toBeFalsy();

      const state = useGitOpsStore.getState();
      expect([
        state.branchError,
        state.branchMutationError,
        state.tagError,
        state.stashError,
        state.worktreeMutationError,
        state.gitflowError,
      ]).toEqual([null, null, null, null, null, null]);
      expect(useToastStore.getState().toasts[0].message).toContain("a: ");
    },
  );

  describe("Undo slice", () => {
    it("says why an undo failed", async () => {
      useGitOpsStore.setState({
        undoInfo: {
          canUndo: true,
          description: "Undo commit",
          reflogMessage: null,
          targetOid: null,
        },
      });
      mockCommands.undoLastOperation.mockResolvedValueOnce(
        err({ type: "DirtyWorkingDirectory" }),
      );

      expect(await useGitOpsStore.getState().performUndo()).toBe(false);

      expect(useToastStore.getState().toasts.at(-1)?.message).toBe(
        "Undo failed: You have uncommitted changes; commit or stash them first",
      );
    });
  });
});

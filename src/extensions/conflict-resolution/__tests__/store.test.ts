import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConflictContent } from "../../../bindings";
import { err, ok } from "../../../core/test-utils/mocks/tauri-commands";

const mockCommands = vi.hoisted(() => ({
  listConflictFiles: vi.fn(),
  getConflictContent: vi.fn(),
  resolveConflictFile: vi.fn(),
  resolveConflictWithSide: vi.fn(),
  getFileDiff: vi.fn(),
}));

const mockToast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}));

const mockInvalidateRepositoryQueries = vi.hoisted(() => vi.fn());

vi.mock("../../../bindings", () => ({ commands: mockCommands }));
vi.mock("@/framework/stores/toast", () => ({ toast: mockToast }));
vi.mock("@/core/lib/repositoryRefresh", () => ({
  invalidateRepositoryQueries: mockInvalidateRepositoryQueries,
}));

import { useGitOpsStore } from "../../../core/stores/domain/git-ops";
import { useConflictStore } from "../store";

const README_CONFLICT: ConflictContent = {
  path: "README.md",
  ours: "Conflict line from develop\n",
  theirs: "Conflict line from conflict-a\n",
  base: "Original line\n",
  oursName: "develop",
  theirsName: "conflict-a",
};

describe("conflict store", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCommands.listConflictFiles.mockResolvedValue(ok(["README.md"]));
    mockCommands.getConflictContent.mockResolvedValue(ok(README_CONFLICT));
    mockCommands.resolveConflictFile.mockResolvedValue(ok(null));
    mockCommands.resolveConflictWithSide.mockResolvedValue(ok(null));
    mockCommands.getFileDiff.mockResolvedValue(
      err({ type: "NotFound", message: "" }),
    );
  });

  describe("loadConflictFiles", () => {
    it("resolves with the conflicted paths and fills the store with placeholders", async () => {
      const paths = await useConflictStore.getState().loadConflictFiles();

      expect(paths).toEqual(["README.md"]);
      const file = useConflictStore.getState().files.get("README.md");
      expect(file).toMatchObject({ path: "README.md", loaded: false });
    });

    it("keeps the same Map instance when the list did not change", async () => {
      const store = useConflictStore.getState();
      await store.loadConflictFiles();
      const first = useConflictStore.getState().files;

      await store.loadConflictFiles();

      expect(useConflictStore.getState().files).toBe(first);
    });

    it("never resolves with undefined, even when the backend fails", async () => {
      const store = useConflictStore.getState();
      await store.loadConflictFiles();
      mockCommands.listConflictFiles.mockResolvedValue(
        err({ type: "NotFound", message: "No repository open" }),
      );

      const paths = await store.loadConflictFiles();

      expect(paths).toEqual(["README.md"]);
      expect(useConflictStore.getState().files.has("README.md")).toBe(true);
    });

    it("keeps loaded content for files that stay conflicted and drops resolved ones", async () => {
      const store = useConflictStore.getState();
      mockCommands.listConflictFiles.mockResolvedValue(
        ok(["README.md", "src/a.ts"]),
      );
      await store.loadConflictFiles();
      await store.openConflictFile("README.md");

      mockCommands.listConflictFiles.mockResolvedValue(ok(["README.md"]));
      await store.loadConflictFiles();

      const { files } = useConflictStore.getState();
      expect([...files.keys()]).toEqual(["README.md"]);
      expect(files.get("README.md")?.oursFullContent).toBe(
        README_CONFLICT.ours,
      );
    });
  });

  describe("openConflictFile", () => {
    it("fills ours/theirs/base from the backend and builds a single hunk", async () => {
      const store = useConflictStore.getState();
      await store.loadConflictFiles();

      const file = await store.openConflictFile("README.md");

      expect(mockCommands.getConflictContent).toHaveBeenCalledWith("README.md");
      expect(file).not.toBeNull();
      expect(file).toMatchObject({
        loaded: true,
        oursFullContent: README_CONFLICT.ours,
        theirsFullContent: README_CONFLICT.theirs,
        baseFullContent: README_CONFLICT.base,
        resultContent: README_CONFLICT.ours,
        oursName: "develop",
        theirsName: "conflict-a",
        status: "unresolved",
      });
      expect(file?.hunks).toHaveLength(1);
      expect(file?.hunks[0]).toMatchObject({
        oursContent: README_CONFLICT.ours,
        theirsContent: README_CONFLICT.theirs,
        resolution: null,
      });
      const state = useConflictStore.getState();
      expect(state.activeFilePath).toBe("README.md");
      expect(state.loadingPath).toBeNull();
      expect(state.files.get("README.md")).toEqual(file);
    });

    it("marks the file as loading while the backend call is pending", async () => {
      let resolveContent: (value: unknown) => void = () => {};
      mockCommands.getConflictContent.mockReturnValue(
        new Promise((resolve) => {
          resolveContent = resolve;
        }),
      );
      const store = useConflictStore.getState();

      const pending = store.openConflictFile("README.md");
      expect(useConflictStore.getState().loadingPath).toBe("README.md");
      expect(useConflictStore.getState().activeFilePath).toBe("README.md");

      resolveContent(ok(README_CONFLICT));
      await pending;
      expect(useConflictStore.getState().loadingPath).toBeNull();
    });

    it("does not refetch an already loaded file, so resolution progress survives re-selection", async () => {
      const store = useConflictStore.getState();
      await store.openConflictFile("README.md");
      store.resolveHunk("README.md", "hunk-0", "theirs");

      const again = await store.openConflictFile("README.md");

      expect(mockCommands.getConflictContent).toHaveBeenCalledTimes(1);
      expect(again?.hunks[0].resolution).toBe("theirs");
      expect(again?.resultContent).toBe(README_CONFLICT.theirs);
    });

    it("reports backend failures with a toast and resolves with null", async () => {
      mockCommands.getConflictContent.mockResolvedValue(
        err({ type: "FileNotConflicted", message: "README.md" }),
      );

      const file = await useConflictStore
        .getState()
        .openConflictFile("README.md");

      expect(file).toBeNull();
      expect(mockToast.error).toHaveBeenCalledWith(
        expect.stringContaining("Failed to load conflict README.md"),
      );
      expect(useConflictStore.getState().loadingPath).toBeNull();
    });
  });

  describe("resolveHunk + markFileResolved", () => {
    it("writes the chosen side to disk, stages it and removes the file from the list", async () => {
      const store = useConflictStore.getState();
      await store.loadConflictFiles();
      await store.openConflictFile("README.md");

      store.resolveHunk("README.md", "hunk-0", "theirs");
      expect(useConflictStore.getState().files.get("README.md")).toMatchObject({
        status: "resolved",
        resultContent: README_CONFLICT.theirs,
      });
      expect(store.isFileFullyResolved("README.md")).toBe(true);

      const resolved = await store.markFileResolved("README.md");

      expect(resolved).toBe(true);
      expect(mockCommands.resolveConflictFile).toHaveBeenCalledWith(
        "README.md",
        README_CONFLICT.theirs,
      );
      expect(useConflictStore.getState().files.has("README.md")).toBe(false);
      expect(useConflictStore.getState().activeFilePath).toBeNull();
      expect(mockToast.success).toHaveBeenCalledWith(
        "README.md resolved and staged",
      );
      expect(mockInvalidateRepositoryQueries).toHaveBeenCalled();
    });

    it("sends the manually edited result when the user typed in the result editor", async () => {
      const store = useConflictStore.getState();
      await store.openConflictFile("README.md");
      store.resolveHunk("README.md", "hunk-0", "both");
      store.updateResultContent("README.md", "hand-merged\n");

      await store.markFileResolved("README.md");

      expect(mockCommands.resolveConflictFile).toHaveBeenCalledWith(
        "README.md",
        "hand-merged\n",
      );
    });

    it("surfaces a backend error with a toast and keeps the file", async () => {
      mockCommands.resolveConflictFile.mockResolvedValue(
        err({ type: "NoMergeInProgress" }),
      );
      const store = useConflictStore.getState();
      await store.openConflictFile("README.md");
      store.resolveHunk("README.md", "hunk-0", "ours");

      const resolved = await store.markFileResolved("README.md");

      expect(resolved).toBe(false);
      expect(mockToast.error).toHaveBeenCalledWith(
        expect.stringContaining("Failed to resolve README.md"),
      );
      expect(mockToast.success).not.toHaveBeenCalled();
      expect(useConflictStore.getState().files.has("README.md")).toBe(true);
    });

    it("surfaces a rejected invoke (IPC failure) with a toast", async () => {
      mockCommands.resolveConflictFile.mockRejectedValue(new Error("ipc down"));
      const store = useConflictStore.getState();
      await store.openConflictFile("README.md");
      store.resolveHunk("README.md", "hunk-0", "ours");

      const resolved = await store.markFileResolved("README.md");

      expect(resolved).toBe(false);
      expect(mockToast.error).toHaveBeenCalledWith(
        "Failed to resolve README.md: ipc down",
      );
    });

    it("refuses to resolve a file whose content was never loaded", async () => {
      const store = useConflictStore.getState();
      await store.loadConflictFiles();

      const resolved = await store.markFileResolved("README.md");

      expect(resolved).toBe(false);
      expect(mockCommands.resolveConflictFile).not.toHaveBeenCalled();
      expect(mockToast.error).toHaveBeenCalled();
      expect(store.isFileFullyResolved("README.md")).toBe(false);
    });
  });

  describe("manual edits", () => {
    const MARKED = "a\n<<<<<<< HEAD\no\n=======\nt\n>>>>>>> x\nb\n";
    const open = async (newContent: string) => {
      mockCommands.getFileDiff.mockResolvedValue(
        ok({ newContent, isBinary: false }),
      );
      await useConflictStore.getState().openConflictFile("README.md");
      return useConflictStore.getState();
    };

    it("lets a conflict merged by hand be marked as resolved", async () => {
      const store = await open(MARKED);
      expect(store.isFileFullyResolved("README.md")).toBe(false);
      store.updateResultContent("README.md", MARKED.replace("o\n", "o2\n"));
      expect(store.isFileFullyResolved("README.md")).toBe(false);

      store.updateResultContent("README.md", "a\no and t\nb\n");
      expect(store.isFileFullyResolved("README.md")).toBe(true);
    });

    it("accepts a file already merged in another editor", async () => {
      const store = await open("merged elsewhere\n");
      expect(store.getActiveFile()?.resultContent).toBe("merged elsewhere\n");
      expect(store.isFileFullyResolved("README.md")).toBe(true);
    });
  });

  it("refuses to write back a file that is not text", async () => {
    // The backend decodes blobs lossily, so saving would destroy the file.
    mockCommands.getConflictContent.mockResolvedValue(
      ok({ ...README_CONFLICT, ours: "\uFFFDPNG\0a", theirs: "\uFFFDPNG\0b" }),
    );
    const store = useConflictStore.getState();
    const file = await store.openConflictFile("README.md");
    store.resolveHunk("README.md", "hunk-0", "ours");

    expect(await store.markFileResolved("README.md")).toBe(false);
    expect(mockCommands.resolveConflictFile).not.toHaveBeenCalled();
    expect(file?.blocked).toMatch(/not a text file/);

    expect(await store.takeSide("README.md", "theirs")).toBe(true);
    expect(mockCommands.resolveConflictWithSide).toHaveBeenCalledWith(
      "README.md",
      "theirs",
    );
  });

  it.each([
    ["a file with text", README_CONFLICT.ours],
    ["an empty file", ""],
  ])("lets either side of a deletion win for %s", async (_, ours) => {
    mockCommands.getConflictContent.mockResolvedValue(
      ok({ ...README_CONFLICT, ours, theirs: null }),
    );
    const store = useConflictStore.getState();
    await store.openConflictFile("README.md");
    expect(store.isFileFullyResolved("README.md")).toBe(false);

    store.resolveHunk("README.md", "hunk-0", "ours");
    await store.markFileResolved("README.md");
    expect(mockCommands.resolveConflictFile).toHaveBeenCalledWith(
      "README.md",
      ours,
    );

    await store.openConflictFile("README.md");
    store.resolveHunk("README.md", "hunk-0", "theirs");
    await store.markFileResolved("README.md");
    expect(mockCommands.resolveConflictWithSide).toHaveBeenCalledWith(
      "README.md",
      "theirs",
    );
  });

  it("does not write an empty file when both sides removed it", async () => {
    mockCommands.getConflictContent.mockResolvedValue(
      ok({ ...README_CONFLICT, ours: null, theirs: null }),
    );
    const store = useConflictStore.getState();
    await store.openConflictFile("README.md");
    expect(await store.markFileResolved("README.md")).toBe(false);
    expect(mockCommands.resolveConflictFile).not.toHaveBeenCalled();
  });

  describe("a file changed on disk after it was opened", () => {
    const onDisk = (newContent: string) =>
      mockCommands.getFileDiff.mockResolvedValue(
        ok({ newContent, isBinary: false }),
      );

    it("is read again when nothing was resolved here yet", async () => {
      const store = useConflictStore.getState();
      onDisk("<<<<<<< a\n1\n=======\n2\n>>>>>>> b\n");
      await store.openConflictFile("README.md");
      onDisk("merged elsewhere\n");
      await store.openConflictFile("README.md");
      expect(store.getActiveFile()?.resultContent).toBe("merged elsewhere\n");
    });

    it("is not overwritten without a warning", async () => {
      const store = useConflictStore.getState();
      onDisk("<<<<<<< a\n1\n=======\n2\n>>>>>>> b\n");
      await store.openConflictFile("README.md");
      store.resolveHunk("README.md", "hunk-0", "ours");
      onDisk("merged elsewhere\n");

      expect(await store.markFileResolved("README.md")).toBe(false);
      expect(mockCommands.resolveConflictFile).not.toHaveBeenCalled();
      expect(store.getActiveFile()?.resultContent).toBe("1\n");

      // Asking again is a decision to keep this result.
      expect(await store.markFileResolved("README.md")).toBe(true);
      expect(mockCommands.resolveConflictFile).toHaveBeenCalledWith(
        "README.md",
        "1\n",
      );
    });
  });

  describe("while something else happens", () => {
    const open = (repoPath: string) =>
      useGitOpsStore.setState({ repoStatus: { repoPath } as never });

    beforeEach(async () => {
      useConflictStore.setState(useConflictStore.getInitialState(), true);
      open("/a");
      await useConflictStore.getState().loadConflictFiles();
    });

    it("never writes the resolution into another repository", async () => {
      await useConflictStore.getState().openConflictFile("README.md");
      mockCommands.getFileDiff.mockImplementation(async () => {
        open("/b");
        return err({ type: "NotFound", message: "" });
      });
      await useConflictStore.getState().markFileResolved("README.md");
      expect(mockCommands.resolveConflictFile).not.toHaveBeenCalled();
    });

    it("drops the content and the list of the repository left meanwhile", async () => {
      const leave = (reply: unknown) => async () => {
        open("/b");
        useConflictStore.setState(useConflictStore.getInitialState(), true);
        return reply;
      };
      mockCommands.getConflictContent.mockImplementation(
        leave(ok(README_CONFLICT)),
      );
      await useConflictStore.getState().openConflictFile("README.md");
      expect(useConflictStore.getState().files.size).toBe(0);

      open("/a");
      mockCommands.listConflictFiles.mockImplementation(
        leave(ok(["README.md"])),
      );
      await useConflictStore.getState().loadConflictFiles();
      expect(useConflictStore.getState().files.size).toBe(0);
    });

    it("resolves a file once when clicked twice", async () => {
      await useConflictStore.getState().openConflictFile("README.md");
      const { markFileResolved } = useConflictStore.getState();
      await Promise.all([
        markFileResolved("README.md"),
        markFileResolved("README.md"),
      ]);
      expect(mockCommands.resolveConflictFile).toHaveBeenCalledTimes(1);
      expect(mockToast.error).not.toHaveBeenCalled();
    });
  });
});

import { useToastStore } from "@/framework/stores/toast";
import { createRepoStatus, err, ok } from "../test-utils/mocks/tauri-commands";
import { useGitOpsStore as useRepositoryStore } from "./domain/git-ops";

const mockCommands = vi.hoisted(() => ({
  openRepository: vi.fn(),
  getRepositoryStatus: vi.fn(),
  closeRepository: vi.fn(),
}));

vi.mock("../../bindings", () => ({
  commands: mockCommands,
}));

describe("useRepositoryStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Set default resolved values
    mockCommands.openRepository.mockResolvedValue(ok(createRepoStatus()));
    mockCommands.getRepositoryStatus.mockResolvedValue(ok(createRepoStatus()));
    mockCommands.closeRepository.mockResolvedValue(ok(null));
  });

  it("has correct initial state", () => {
    const state = useRepositoryStore.getState();
    expect(state.repoStatus).toBeNull();
    expect(state.repoIsLoading).toBe(false);
    expect(state.repoError).toBeNull();
  });

  it("openRepository sets status on success", async () => {
    const repoStatus = createRepoStatus({ branchName: "develop" });
    mockCommands.openRepository.mockResolvedValueOnce(ok(repoStatus));

    await useRepositoryStore.getState().openRepository("/test/repo");

    const state = useRepositoryStore.getState();
    expect(state.repoStatus).toEqual(repoStatus);
    expect(state.repoIsLoading).toBe(false);
    expect(state.repoError).toBeNull();
  });

  it("openRepository sets error on failure", async () => {
    mockCommands.openRepository.mockResolvedValueOnce(
      err({ type: "NotARepository", message: "Not a git repo" }),
    );

    await expect(
      useRepositoryStore.getState().openRepository("/bad/path"),
    ).rejects.toThrow();

    const state = useRepositoryStore.getState();
    expect(state.repoStatus).toBeNull();
    expect(state.repoIsLoading).toBe(false);
    expect(state.repoError).toBeTruthy();
  });

  it("keeps the open repository when another one cannot be opened", async () => {
    await useRepositoryStore.getState().openRepository("/test/repo");
    mockCommands.openRepository.mockResolvedValueOnce(
      err({ type: "PathNotFound", message: "/gone" }),
    );

    expect(await useRepositoryStore.getState().switchToWorktree("/gone")).toBe(
      false,
    );

    const state = useRepositoryStore.getState();
    expect(state.repoStatus?.repoPath).toBe("/test/repo");
    expect(state.repoIsLoading).toBe(false);
    expect(useToastStore.getState().toasts.map((t) => t.message)).toEqual([
      "Could not switch to this worktree: Path '/gone' does not exist",
    ]);
  });

  it("keeps the same status object when a refresh changes nothing", async () => {
    await useRepositoryStore.getState().openRepository("/test/repo");
    const before = useRepositoryStore.getState().repoStatus;
    await useRepositoryStore.getState().refreshRepoStatus();
    expect(useRepositoryStore.getState().repoStatus).toBe(before);
  });

  it("resets state between tests (auto-reset verification)", () => {
    const state = useRepositoryStore.getState();
    expect(state.repoStatus).toBeNull();
    expect(state.repoIsLoading).toBe(false);
    expect(state.repoError).toBeNull();
  });
});

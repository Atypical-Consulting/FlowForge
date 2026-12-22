import { ExtensionAPI } from "@/framework/extension-system/ExtensionAPI";
import { useToolbarRegistry } from "@/framework/extension-system/toolbarRegistry";
import { getNavigationActor } from "@/framework/layout/navigation/context";
import { useGitOpsStore } from "../../core/stores/domain/git-ops";

const mockCommands = vi.hoisted(() => ({
  isGitRepository: vi.fn(),
  openRepository: vi.fn(),
  getRepositoryStatus: vi.fn(),
}));

vi.mock("../../bindings", () => ({ commands: mockCommands }));

import { onActivate } from "../repository";

describe("repository extension, with a repository open", () => {
  let api: ExtensionAPI;

  beforeEach(async () => {
    vi.clearAllMocks();
    useGitOpsStore.setState({ repoStatus: { repoPath: "/a" } as never });
    getNavigationActor().send({ type: "RESET_STACK" });
    api = new ExtensionAPI("repository");
    await onActivate(api);
  });

  afterEach(() => api.cleanup());

  it("refreshes the status and header from the Refresh All button", async () => {
    mockCommands.getRepositoryStatus.mockResolvedValue({
      status: "ok",
      data: { repoPath: "/a", branchName: "moved" },
    });
    await useToolbarRegistry
      .getState()
      .get("ext:repository:refresh-all")
      ?.execute();

    expect(useGitOpsStore.getState().repoStatus?.branchName).toBe("moved");
  });
});

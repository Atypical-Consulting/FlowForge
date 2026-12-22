import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import "@/core/workflows";
import { useGitOpsStore } from "../../stores/domain/git-ops";
import { useUIStore } from "../../stores/domain/ui-state";
import { createRepoStatus } from "../../test-utils";
import { useRepositorySession } from "../useRepositorySession";

vi.mock("../../lib/repositoryRefresh", () => ({
  refreshRepositoryState: vi.fn(async () => {}),
}));

const show = (repoPath: string) =>
  act(() =>
    useGitOpsStore.setState({ repoStatus: createRepoStatus({ repoPath }) }),
  );

function setup() {
  const queryClient = new QueryClient();
  renderHook(() => useRepositorySession(), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
  show("/one");
  return queryClient;
}

describe("useRepositorySession", () => {
  it("forgets the previous repository when another one is opened", () => {
    const queryClient = setup();
    queryClient.setQueryData(["stagingStatus"], { unstaged: ["README.md"] });
    useUIStore.setState({
      stagingSelectedFile: { path: "README.md" } as never,
    });
    useGitOpsStore.setState({ branchError: "from the first repository" });

    show("/two");
    expect(queryClient.getQueryData(["stagingStatus"])).toBeUndefined();
    expect(useUIStore.getState().stagingSelectedFile).toBeNull();
    expect(useGitOpsStore.getState().branchError).toBeNull();
    expect(useGitOpsStore.getState().repoStatus?.repoPath).toBe("/two");
  });
});

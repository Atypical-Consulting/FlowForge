import { QueryClient } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import type { RepoStatus } from "../../../bindings";
import { useGitOpsStore } from "../../stores/domain/git-ops";
import { refreshAfterChange } from "../repositoryRefresh";

const initial = useGitOpsStore.getState();
afterEach(() => useGitOpsStore.setState(initial, true));

const open = (repoPath: string) =>
  useGitOpsStore.setState({ repoStatus: { repoPath } as RepoStatus });

it("does not lose a change in a repository opened during a refresh", async () => {
  let end = () => {};
  const refreshRepoStatus = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        end = resolve;
      }),
  );
  useGitOpsStore.setState({
    refreshRepoStatus,
    loadUndoInfo: vi.fn(async () => {}),
  });
  const queryClient = new QueryClient();

  open("/first");
  refreshAfterChange(["/first/a.txt"], queryClient);
  open("/second");
  refreshAfterChange(["/second/b.txt"], queryClient);
  expect(refreshRepoStatus).toHaveBeenCalledTimes(1);
  end();

  await vi.waitFor(() => expect(refreshRepoStatus).toHaveBeenCalledTimes(2));
  end();
});

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { useStagingActions } from "../blades/staging-changes/hooks/useStagingActions";
import { useGitOpsStore } from "../stores/domain/git-ops";
import { createRepoStatus } from "../test-utils";

const mocks = vi.hoisted(() => ({
  stageFiles: vi.fn(),
  createCommit: vi.fn(),
}));
vi.mock("../../bindings", () => ({ commands: mocks }));

import { useCommitExecution } from "./useCommitExecution";

/** Stage a file, then commit while the backend is still staging. */
async function stageThenCommit() {
  vi.clearAllMocks();
  useGitOpsStore.setState({ repoStatus: createRepoStatus({ repoPath: "/a" }) });
  let staged = (_: unknown) => {};
  mocks.stageFiles.mockReturnValue(
    new Promise((resolve) => {
      staged = resolve;
    }),
  );
  mocks.createCommit.mockResolvedValue({ status: "ok", data: "oid" });
  const client = new QueryClient();
  const { result } = renderHook(
    () => ({ ...useStagingActions(), ...useCommitExecution() }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  let commit: Promise<boolean> = Promise.resolve(false);
  await act(async () => {
    result.current.stageFiles([
      { path: "a.txt", status: "modified", additions: 1, deletions: 0 },
    ]);
    commit = result.current.commit("feat: a");
  });
  await waitFor(() => expect(result.current.isCommitting).toBe(true));
  expect(mocks.createCommit).not.toHaveBeenCalled();
  return {
    commit,
    finishStaging: () => act(async () => staged({ status: "ok", data: null })),
  };
}

it("commits after the file staged just before, not beside it", async () => {
  const { commit, finishStaging } = await stageThenCommit();
  await finishStaging();
  expect(await commit).toBe(true);
  expect(mocks.createCommit).toHaveBeenCalledWith("feat: a", false);
});

it("does not commit in the repository opened while it waited", async () => {
  const { commit, finishStaging } = await stageThenCommit();
  useGitOpsStore.setState({ repoStatus: createRepoStatus({ repoPath: "/b" }) });
  await finishStaging();
  expect(await commit).toBe(false);
  expect(mocks.createCommit).not.toHaveBeenCalled();
});

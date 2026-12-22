import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { useGitOpsStore } from "../../stores/domain/git-ops";
import {
  createCommitGraph,
  createCommitSummary,
  createRepoStatus,
  ok,
} from "../../test-utils/mocks/tauri-commands";
import { useCommitGraph } from "../useCommitGraph";

const mockCommands = vi.hoisted(() => ({ getCommitGraph: vi.fn() }));
vi.mock("../../../bindings", () => ({ commands: mockCommands }));

const serve = (oid: string, version: string) =>
  mockCommands.getCommitGraph.mockResolvedValue(
    ok(
      createCommitGraph({
        commits: [createCommitSummary({ oid })],
        total: 1,
        version,
      }),
    ),
  );
const firstOid = () => useGitOpsStore.getState().graphCommits[0]?.oid;

it("follows commitHistory, and keeps the selection", async () => {
  serve("a", "1");
  useGitOpsStore.setState({ repoStatus: createRepoStatus() });
  const queryClient = new QueryClient();
  renderHook(() => useCommitGraph("all"), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children),
  });
  await waitFor(() => expect(firstOid()).toBe("a"));
  act(() => useGitOpsStore.getState().selectCommit("a"));

  // The status alone changes nothing
  act(() =>
    useGitOpsStore.setState({
      repoStatus: createRepoStatus({ isDirty: true }),
    }),
  );
  expect(mockCommands.getCommitGraph).toHaveBeenCalledTimes(1);

  serve("b", "2");
  await act(() =>
    queryClient.invalidateQueries({ queryKey: ["commitHistory"] }),
  );
  await waitFor(() => expect(firstOid()).toBe("b"));
  expect(useGitOpsStore.getState().topologySelectedCommit).toBe("a");
});

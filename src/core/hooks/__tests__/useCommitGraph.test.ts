import { act, renderHook } from "@testing-library/react";
import { useGitOpsStore } from "../../stores/domain/git-ops";
import { createRepoStatus, ok } from "../../test-utils/mocks/tauri-commands";
import { useCommitGraph } from "../useCommitGraph";

const mockCommands = vi.hoisted(() => ({ getCommitGraph: vi.fn() }));
vi.mock("../../../bindings", () => ({ commands: mockCommands }));

it("keeps the graph and the selection when the repository status is refreshed", async () => {
  mockCommands.getCommitGraph.mockResolvedValue(
    ok({ nodes: [{ oid: "a" }], edges: [] }),
  );
  useGitOpsStore.setState({ repoStatus: createRepoStatus() });
  const { result } = renderHook(() => useCommitGraph());
  await act(async () => {});
  act(() => result.current.selectCommit("a"));

  act(() =>
    useGitOpsStore.setState({
      repoStatus: createRepoStatus({ isDirty: true }),
    }),
  );

  expect(result.current.nodes).toHaveLength(1);
  expect(result.current.selectedCommit).toBe("a");
});

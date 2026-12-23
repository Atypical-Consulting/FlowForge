import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createCommit: vi.fn(),
  pushToRemote: vi.fn(),
  getRemotes: vi.fn(),
}));
vi.mock("../../../bindings", () => ({ commands: mocks }));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));

import { useToastStore } from "@/framework/stores/toast";
import { useGitOpsStore } from "../../stores/domain/git-ops";
import { useCommitExecution } from "../useCommitExecution";

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    {children}
  </QueryClientProvider>
);
const messages = () => useToastStore.getState().toasts.map((t) => t.message);

describe("useCommitExecution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useToastStore.setState({ toasts: [] });
  });

  it("reports a refused commit as a failure and does not push", async () => {
    mocks.createCommit.mockResolvedValue({
      status: "error",
      error: { type: "UnresolvedConflicts", message: "a.txt" },
    });
    const onCommitSuccess = vi.fn();
    const { result } = renderHook(
      () => useCommitExecution({ onCommitSuccess }),
      { wrapper },
    );

    await act(() => result.current.commitAndPush("feat: x"));

    expect(onCommitSuccess).not.toHaveBeenCalled();
    expect(mocks.pushToRemote).not.toHaveBeenCalled();
    expect(messages()).toEqual([
      "Commit failed: Resolve the conflicts in a.txt first",
    ]);
  });

  it("pushes to the remote of the repository, whatever its name", async () => {
    mocks.createCommit.mockResolvedValue({ status: "ok", data: {} });
    mocks.getRemotes.mockResolvedValue({
      status: "ok",
      data: [{ name: "github", url: "" }],
    });
    mocks.pushToRemote.mockResolvedValue({
      status: "error",
      error: { type: "NetworkError", message: "offline" },
    });
    const { result } = renderHook(() => useCommitExecution(), { wrapper });

    await act(() => result.current.commitAndPush("feat: x"));

    expect(mocks.pushToRemote).toHaveBeenCalledWith(
      "github",
      expect.anything(),
    );
    expect(result.current.isPushing).toBe(false);
  });

  it("does not push another repository opened while committing", async () => {
    useGitOpsStore.setState({ repoStatus: { repoPath: "/a" } as never });
    mocks.createCommit.mockImplementation(async () => {
      useGitOpsStore.setState({ repoStatus: { repoPath: "/b" } as never });
      return { status: "ok", data: {} };
    });
    const { result } = renderHook(() => useCommitExecution(), { wrapper });

    await act(() => result.current.commitAndPush("feat: x"));

    expect(mocks.createCommit).toHaveBeenCalled();
    expect(mocks.pushToRemote).not.toHaveBeenCalled();
    // Nor offer to
    expect(useToastStore.getState().toasts[0].action).toBeUndefined();
  });

  it("creates one commit when submitted twice in a row", async () => {
    mocks.createCommit.mockResolvedValue({ status: "ok", data: {} });
    const { result } = renderHook(() => useCommitExecution(), { wrapper });

    await act(async () => {
      await Promise.all([
        result.current.commit("feat: x"),
        result.current.commit("feat: x"),
      ]);
    });

    expect(mocks.createCommit).toHaveBeenCalledTimes(1);
  });
});

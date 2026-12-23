import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  stageHunks: vi.fn(),
  getFileDiffHunks: vi.fn(),
}));
vi.mock("../../../../bindings", () => ({ commands: mocks }));

import { useHunkStaging } from "./useHunkStaging";

it("ignores a second click until the hunks are up to date", async () => {
  // Hunk 0 of the old list is staged: index 0 now means the next hunk.
  mocks.stageHunks.mockResolvedValue({ status: "ok", data: null });
  mocks.getFileDiffHunks.mockResolvedValueOnce({
    status: "ok",
    data: [{ id: "first" }, { id: "second" }],
  });
  let refreshed = (_: unknown) => {};
  mocks.getFileDiffHunks.mockReturnValueOnce(
    new Promise((resolve) => {
      refreshed = resolve;
    }),
  );
  const client = new QueryClient();
  const { result } = renderHook(
    () => useHunkStaging({ filePath: "a", staged: false }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await waitFor(() => expect(result.current.isLoadingHunks).toBe(false));

  act(() => result.current.toggleHunk(0));
  await waitFor(() => expect(mocks.getFileDiffHunks).toHaveBeenCalledTimes(2));
  await act(async () => result.current.toggleHunk(0));
  expect(mocks.stageHunks).toHaveBeenCalledTimes(1);

  await act(async () => refreshed({ status: "ok", data: [{ id: "second" }] }));
  await waitFor(() => expect(result.current.isOperationPending).toBe(false));
  act(() => result.current.toggleHunk(0));
  await waitFor(() => expect(mocks.stageHunks).toHaveBeenCalledTimes(2));
  expect(mocks.stageHunks.mock.calls).toEqual([
    ["a", ["first"]],
    ["a", ["second"]],
  ]);
});

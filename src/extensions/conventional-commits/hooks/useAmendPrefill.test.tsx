import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getLastCommitMessage: vi.fn() }));
vi.mock("../../../bindings", () => ({ commands: mocks }));

import { useConventionalStore } from "../store";
import { useAmendPrefill } from "./useAmendPrefill";

it("prefills the body of a last commit that is not conventional", async () => {
  mocks.getLastCommitMessage.mockResolvedValue({
    status: "ok",
    data: { fullMessage: "Tidy up\n\nwhy it matters\n" },
  });
  const { result } = renderHook(
    () => useAmendPrefill({ mode: "conventional" }),
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    },
  );
  await act(() =>
    result.current.prefillConventional(useConventionalStore.getState()),
  );
  expect(useConventionalStore.getState()).toMatchObject({
    description: "Tidy up",
    body: "why it matters",
  });
});

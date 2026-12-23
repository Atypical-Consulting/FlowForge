import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DiffHunkDetail, DiffLineOrigin } from "../../../../bindings";

const mocks = vi.hoisted(() => ({
  stageLines: vi.fn(),
  unstageLines: vi.fn(),
}));
vi.mock("../../../../bindings", () => ({ commands: mocks }));

import { useLineStaging } from "./useLineStaging";

const hunk = (
  index: number,
  lines: [DiffLineOrigin, number | null, number | null][],
): DiffHunkDetail => ({
  index,
  id: `hunk-${index}`,
  oldStart: 1,
  oldLines: 1,
  newStart: 1,
  newLines: 1,
  header: "",
  lines: lines.map(([origin, oldLineno, newLineno]) => ({
    origin,
    oldLineno,
    newLineno,
    content: "",
  })),
});
const HUNKS = [
  hunk(0, [
    ["deletion", 5, null],
    ["addition", null, 5],
    ["context", 6, 6],
    ["addition", null, 7],
  ]),
  hunk(1, [["addition", null, 40]]),
];

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    {children}
  </QueryClientProvider>
);
const setup = () =>
  renderHook(
    ({ hunks }) => useLineStaging({ filePath: "a", staged: false, hunks }),
    { wrapper, initialProps: { hunks: HUNKS } },
  );
const flush = () => act(async () => {});

describe("useLineStaging", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.stageLines.mockResolvedValue({ status: "ok", data: null });
  });

  it("selects only changed lines in a range", () => {
    const { result } = setup();
    act(() => result.current.toggleLine("+5"));
    act(() => result.current.selectRange("+7"));
    expect([...result.current.selectedLines]).toEqual(["+5", "+7"]);
  });

  it("stages the ticked lines of every hunk, last hunk first", async () => {
    // Staging a hunk renumbers the ones after it, never the ones before.
    const { result } = setup();
    act(() => result.current.toggleLine("-5"));
    act(() => result.current.toggleLine("+40"));
    act(() => result.current.stageSelectedLines());
    await flush();
    expect(mocks.stageLines.mock.calls).toEqual([
      ["a", "hunk-1", [{ start: 40, end: 40, kind: "addition" }]],
      ["a", "hunk-0", [{ start: 5, end: 5, kind: "deletion" }]],
    ]);
  });

  it("drops the selection when the hunks change under it", () => {
    const { result, rerender } = setup();
    act(() => result.current.toggleLine("+5"));
    rerender({ hunks: [...HUNKS] });
    expect(result.current.hasSelection).toBe(false);
  });
});

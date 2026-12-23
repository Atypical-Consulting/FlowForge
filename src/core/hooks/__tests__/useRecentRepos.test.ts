import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fakeStore = vi.hoisted(() => {
  const data = new Map<string, unknown>();
  return {
    data,
    get: vi.fn(async (key: string) => data.get(key)),
    set: vi.fn(async (key: string, value: unknown) => {
      data.set(key, value);
    }),
    save: vi.fn(async () => {}),
  };
});

vi.mock("@/framework/stores/persistence/tauri", () => ({
  getStore: async () => fakeStore,
}));

import { useToastStore } from "@/framework/stores/toast";
import { usePreferencesStore } from "../../stores/domain/preferences";
import { recordRecentRepo, useRecentRepos } from "../useRecentRepos";

describe("useRecentRepos persistence", () => {
  beforeEach(() => {
    fakeStore.data.clear();
    usePreferencesStore.setState({ navPinnedRepoPaths: [] });
    vi.clearAllMocks();
  });

  it("flushes the store to disk after recording an open", async () => {
    const { result } = renderHook(() => useRecentRepos());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await result.current.addRecentRepo("/tmp/repo-a", "repo-a");
    });

    // Regression: without save() the new timestamp only lived in memory and
    // was lost when the app closed, so the welcome list kept a stale order.
    expect(fakeStore.set).toHaveBeenCalledTimes(1);
    expect(fakeStore.save).toHaveBeenCalledTimes(1);
    const saved = fakeStore.data.get("recent-repositories") as Array<{
      path: string;
      lastOpened: number;
    }>;
    expect(saved[0].path).toBe("/tmp/repo-a");
    expect(saved[0].lastOpened).toBeGreaterThan(0);
  });

  it("moves a re-opened repository to the front with a fresh timestamp", async () => {
    fakeStore.data.set("recent-repositories", [
      { path: "/tmp/other", name: "other", lastOpened: 2 },
      { path: "/tmp/repo-a", name: "repo-a", lastOpened: 1 },
    ]);
    const { result } = renderHook(() => useRecentRepos());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await result.current.addRecentRepo("/tmp/repo-a");
    });

    const saved = fakeStore.data.get("recent-repositories") as Array<{
      path: string;
      lastOpened: number;
    }>;
    expect(saved.map((r) => r.path)).toEqual(["/tmp/repo-a", "/tmp/other"]);
    expect(saved[0].lastOpened).toBeGreaterThan(2);
    expect(fakeStore.save).toHaveBeenCalled();
  });

  it("never pushes a pinned repository out of the list", async () => {
    fakeStore.data.set("recent-repositories", [
      ...Array.from({ length: 9 }, (_, i) => ({
        path: `/tmp/${i}`,
        name: `${i}`,
        lastOpened: 100 - i,
      })),
      { path: "/tmp/pinned", name: "pinned", lastOpened: 1, isPinned: true },
    ]);
    // Pinned on the welcome page of an earlier version.
    await usePreferencesStore.getState().initNavigation();
    await recordRecentRepo("/tmp/new");

    const saved = fakeStore.data.get("recent-repositories") as Array<{
      path: string;
    }>;
    const paths = saved.map((r) => r.path);
    expect(paths).toHaveLength(10);
    expect(paths).toContain("/tmp/pinned");
    expect(paths).not.toContain("/tmp/8");
  });

  const recents = (...paths: string[]) =>
    fakeStore.data.set(
      "recent-repositories",
      paths.map((path, i) => ({ path, name: path, lastOpened: 10 - i })),
    );

  it("shares its pins with the repository switcher", async () => {
    recents("/a", "/b");
    const { result } = renderHook(() => useRecentRepos());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(() => usePreferencesStore.getState().pinRepo("/b"));
    expect(result.current.recentRepos[0]).toMatchObject({
      path: "/b",
      isPinned: true,
    });
    await act(() => result.current.togglePin("/b"));
    expect(usePreferencesStore.getState().navPinnedRepoPaths).toEqual([]);
    expect(result.current.recentRepos[0].path).toBe("/a");
  });

  it("removes both of two entries removed in a row", async () => {
    recents("/a", "/b", "/c");
    const { result } = renderHook(() => useRecentRepos());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await act(async () => {
      await Promise.all([
        result.current.removeRecentRepo("/a"),
        result.current.removeRecentRepo("/b"),
      ]);
    });
    expect(result.current.recentRepos.map((r) => r.path)).toEqual(["/c"]);
  });

  it("removes an entry and says so when the list cannot be saved", async () => {
    recents("/a", "/b");
    const { result } = renderHook(() => useRecentRepos());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    vi.spyOn(console, "error").mockImplementation(() => {});
    fakeStore.save.mockRejectedValue(new Error("disk full"));

    await act(() => result.current.removeRecentRepo("/a"));

    expect(result.current.recentRepos.map((r) => r.path)).toEqual(["/b"]);
    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({
        type: "error",
        message: expect.stringContaining("cannot be saved"),
      }),
    ]);
  });
});

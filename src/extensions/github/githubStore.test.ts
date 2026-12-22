import { beforeEach, describe, expect, it, vi } from "vitest";

const commands = vi.hoisted(() => ({
  githubStartDeviceFlow: vi.fn(),
  githubPollAuth: vi.fn(),
  githubSignOut: vi.fn(),
  githubCheckRateLimit: vi.fn(),
  githubDetectRemotes: vi.fn(),
}));
vi.mock("../../bindings", () => ({ commands }));

import { queryClient } from "../../core/lib/queryClient";
import {
  getSelectedRemote,
  toGitHubError,
  useGitHubStore,
} from "./githubStore";

const ok = <T>(data: T) => ({ status: "ok" as const, data });
const err = (type: string, message?: string) => ({
  status: "error" as const,
  error: { type, message },
});
const initial = useGitHubStore.getState();
const store = () => useGitHubStore.getState();

/** Let the pending promise callbacks run, without advancing the clock. */
const flush = () => vi.advanceTimersByTimeAsync(0);

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  useGitHubStore.setState(initial, true);
  commands.githubSignOut.mockResolvedValue(ok(null));
  commands.githubCheckRateLimit.mockResolvedValue(err("NetworkError", "x"));
  let flows = 0;
  commands.githubStartDeviceFlow.mockImplementation(async () => {
    flows += 1;
    return ok({
      deviceCode: `device-${flows}`,
      userCode: `USER-${flows}`,
      verificationUri: "https://github.com/login/device",
      expiresIn: 900,
      interval: 5,
    });
  });
});

const signedIn = ok({
  authenticated: true,
  username: "octocat",
  avatarUrl: null,
  scopes: ["repo"],
});

describe("GitHub sign-in", () => {
  it("keeps polling through a network failure", async () => {
    commands.githubPollAuth
      .mockResolvedValueOnce(err("NetworkError", "timed out"))
      .mockResolvedValueOnce(signedIn);

    await store().startDeviceFlow(["repo"]);
    await flush();
    expect(store().authStep).toBe("device-code");

    await vi.advanceTimersByTimeAsync(5000);
    expect(store().authStep).toBe("success");
  });

  it("ignores the answer to a poll that was cancelled", async () => {
    const poll = deferred<unknown>();
    commands.githubPollAuth.mockReturnValueOnce(poll.promise);
    await store().startDeviceFlow(["repo"]);

    store().cancelAuth();
    poll.resolve(signedIn);
    await flush();

    expect(store()).toMatchObject({
      authStep: "scopes",
      isAuthenticated: false,
    });
    // The backend had stored the token by then
    expect(commands.githubSignOut).toHaveBeenCalledOnce();
  });

  it("polls only for the latest code after a restart", async () => {
    const stale = deferred<unknown>();
    commands.githubPollAuth
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValue(err("AuthorizationPending"));
    await store().startDeviceFlow(["repo"]);
    store().cancelAuth();
    await store().startDeviceFlow(["repo"]);
    stale.resolve(err("AuthorizationPending"));
    await flush();

    commands.githubPollAuth.mockClear();
    await vi.advanceTimersByTimeAsync(5000);
    expect(commands.githubPollAuth.mock.calls).toEqual([["device-2", 5]]);
  });

  it("starts a single flow however often Continue is pressed", async () => {
    commands.githubPollAuth.mockResolvedValue(err("AuthorizationPending"));
    await Promise.all([
      store().startDeviceFlow(["repo"]),
      store().startDeviceFlow(["repo"]),
    ]);
    expect(commands.githubStartDeviceFlow).toHaveBeenCalledOnce();
  });

  it("forgets the account's data on sign-out", async () => {
    useGitHubStore.setState({ isAuthenticated: true });
    queryClient.setQueryData(["ext:github", "issues"], "private");
    await store().signOut();
    expect(queryClient.getQueryData(["ext:github", "issues"])).toBeUndefined();
  });

  it("signs out when GitHub no longer accepts the token", () => {
    useGitHubStore.setState({ isAuthenticated: true, authStep: "success" });
    const error = toGitHubError({ type: "NotAuthenticated" });
    expect(error.message).toMatch(/sign in again/i);
    expect(store()).toMatchObject({
      isAuthenticated: false,
      authStep: "scopes",
    });

    useGitHubStore.setState({ isAuthenticated: true });
    expect(toGitHubError({ type: "NotFound", message: "gone" }).message).toBe(
      "gone",
    );
    expect(store().isAuthenticated).toBe(true);
  });

  it("follows the repository when it changes", async () => {
    const remote = (remoteName: string, repo: string) => ({
      remoteName,
      owner: "o",
      repo,
      url: "",
    });
    const slow = deferred<unknown>();
    commands.githubDetectRemotes
      .mockResolvedValueOnce(ok([remote("fork", "a"), remote("origin", "a2")]))
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValueOnce(ok([remote("origin", "c")]));

    await store().detectRemotes();
    expect(getSelectedRemote()?.repo).toBe("a2");

    store().resetRemotes();
    const pending = store().detectRemotes();
    await store().detectRemotes();
    slow.resolve(ok([remote("origin", "b")]));
    await pending;
    expect(getSelectedRemote()?.repo).toBe("c");
  });

  it("keeps the selected repository when a remote is added", async () => {
    const remote = (remoteName: string) => ({
      remoteName,
      owner: "o",
      repo: remoteName,
      url: "",
    });
    const fork = [remote("fork"), remote("origin")];
    commands.githubDetectRemotes
      .mockResolvedValueOnce(ok(fork))
      .mockResolvedValueOnce(ok([remote("added"), ...fork]));
    await store().detectRemotes();
    store().setSelectedRemote(0);
    await store().detectRemotes();
    expect(store().detectedRemotes).toHaveLength(3);
    expect(getSelectedRemote()?.repo).toBe("fork");
  });
});

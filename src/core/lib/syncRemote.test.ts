import { useToastStore } from "@/framework/stores/toast";
import { gitHookBus } from "../services/gitHookBus";
import { useGitOpsStore } from "../stores/domain/git-ops";
import { usePreferencesStore } from "../stores/domain/preferences";
import { ok } from "../test-utils/mocks/tauri-commands";
import { getSyncRemote, runSync } from "./syncRemote";

const mocks = vi.hoisted(() => ({
  getRemotes: vi.fn(),
  pushToRemote: vi.fn(),
  pullFromRemote: vi.fn(),
  fetchFromRemote: vi.fn(),
}));
vi.mock("../../bindings", () => ({ commands: mocks }));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));

function configure(defaultRemote: string, ...remotes: string[]) {
  const { settingsData } = usePreferencesStore.getState();
  usePreferencesStore.setState({
    settingsData: {
      ...settingsData,
      git: { ...settingsData.git, defaultRemote },
    },
  });
  mocks.getRemotes.mockResolvedValue(
    ok(remotes.map((name) => ({ name, url: "" }))),
  );
}

const pushed = {
  success: true,
  message: "",
  branch: "main",
  remote: "github",
  commitsTransferred: 1,
};

it.each([
  ["fork", ["origin", "fork"], "fork"],
  ["fork", ["github", "origin"], "origin"],
  ["origin", ["github"], "github"],
  ["", ["a", "origin"], "origin"],
  ["origin", [], "origin"],
])(
  "with the setting %j and the remotes %j uses %s",
  async (setting, remotes, expected) => {
    configure(setting, ...remotes);
    expect(await getSyncRemote()).toBe(expected);
  },
);

it("prefers the remotes of the current branch", async () => {
  configure("origin");
  mocks.getRemotes.mockResolvedValue(
    ok([
      { name: "origin", url: "" },
      { name: "upstream", url: "", pullsHere: true },
      { name: "fork", url: "", pushesHere: true },
    ]),
  );
  expect(await getSyncRemote("pull")).toBe("upstream");
  expect(await getSyncRemote("fetch")).toBe("upstream");
  expect(await getSyncRemote("push")).toBe("fork");
});

it("runs one sync at a time and tells the panels when it is done", async () => {
  configure("origin", "github");
  let finish!: (result: unknown) => void;
  mocks.pushToRemote.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const onPush = vi.fn();
  const unsubscribe = gitHookBus.onDid("push", onPush, "test");

  const push = runSync("push");
  await vi.waitFor(() => expect(mocks.pushToRemote).toHaveBeenCalled());
  expect(mocks.pushToRemote.mock.calls[0][0]).toBe("github");
  expect(await runSync("pull")).toBe(false);
  expect(mocks.pullFromRemote).not.toHaveBeenCalled();
  expect(useToastStore.getState().toasts.at(-1)?.message).toContain("push");

  finish(ok(pushed));
  expect(await push).toBe(true);
  await vi.waitFor(() => expect(onPush).toHaveBeenCalled());
  unsubscribe();
});

it("does not push another repository opened while reading the remotes", async () => {
  mocks.pushToRemote.mockClear();
  useGitOpsStore.setState({ repoStatus: { repoPath: "/a" } as never });
  mocks.getRemotes.mockImplementation(async () => {
    useGitOpsStore.setState({ repoStatus: { repoPath: "/b" } as never });
    return ok([]);
  });

  expect(await runSync("push")).toBe(false);
  expect(mocks.pushToRemote).not.toHaveBeenCalled();
});

it("offers to retry a crashed push only in the repository it was for", async () => {
  configure("origin", "origin");
  mocks.pushToRemote.mockRejectedValue(new Error("lost"));
  await runSync("push");
  expect(useToastStore.getState().toasts.at(-1)?.action?.label).toBe("Retry");

  mocks.pushToRemote.mockImplementation(async () => {
    useGitOpsStore.setState({ repoStatus: { repoPath: "/c" } as never });
    throw new Error("lost");
  });
  await runSync("push");
  expect(useToastStore.getState().toasts.at(-1)?.action).toBeUndefined();
});

it("a new attempt takes away the failure of the last one, not of the others", async () => {
  configure("origin", "origin");
  useToastStore.getState().clearAll();
  mocks.fetchFromRemote.mockRejectedValue(new Error("fetch down"));
  mocks.pushToRemote.mockRejectedValueOnce(new Error("push down"));
  await runSync("fetch");
  await runSync("push");
  mocks.pushToRemote.mockResolvedValue(ok(pushed));
  await runSync("push");

  const messages = useToastStore.getState().toasts.map((t) => t.type);
  expect(messages).toEqual(["error", "success"]);
  expect(useToastStore.getState().toasts[0].message).toMatch(/fetch/i);
});

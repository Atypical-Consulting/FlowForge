import { getCommandById } from "@/framework/command-palette/commandRegistry";
import { ExtensionAPI } from "@/framework/extension-system/ExtensionAPI";
import { useToolbarRegistry } from "@/framework/extension-system/toolbarRegistry";
import { useToastStore } from "@/framework/stores/toast";
import { useGitOpsStore } from "../../../core/stores/domain/git-ops";
import { usePreferencesStore } from "../../../core/stores/domain/preferences";
import { err, ok } from "../../../core/test-utils/mocks/tauri-commands";

const mockCommands = vi.hoisted(() => ({
  pushToRemote: vi.fn(),
  pullFromRemote: vi.fn(),
  fetchFromRemote: vi.fn(),
  getRemotes: vi.fn(),
  cancelSync: vi.fn(),
  stageAll: vi.fn(),
  listConflictFiles: vi.fn(async () => ({ status: "ok", data: [] })),
}));
vi.mock("../../../bindings", () => ({ commands: mockCommands }));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));

import { onActivate } from "../index";

const toasts = () =>
  useToastStore.getState().toasts.map((t) => `${t.type}: ${t.message}`);
const run = (id: string) => getCommandById(`ext:sync:${id}`)?.action();
const pushed = ok({
  success: true,
  message: "",
  branch: "main",
  remote: "origin",
  commitsTransferred: 1,
  updatedRefs: 0,
  upToDate: false,
  upstreamSet: false,
});

let api: ExtensionAPI;
beforeEach(async () => {
  vi.clearAllMocks();
  useToastStore.getState().clearAll();
  mockCommands.getRemotes.mockResolvedValue(ok([{ name: "origin", url: "" }]));
  mockCommands.pushToRemote.mockResolvedValue(pushed);
  api = new ExtensionAPI("sync");
  await onActivate(api);
});
afterEach(() => api.cleanup());

it("reports a failed Stage All Files as a failure", async () => {
  mockCommands.stageAll.mockResolvedValue(
    err({ type: "Internal", message: "index is locked" }),
  );
  await run("stage-all");
  expect(toasts()).toEqual(["error: Failed to stage: index is locked"]);
});

it("uses the only remote when it is not called origin", async () => {
  mockCommands.getRemotes.mockResolvedValue(
    ok([{ name: "upstream", url: "" }]),
  );
  await run("push");
  expect(mockCommands.pushToRemote).toHaveBeenCalledWith(
    "upstream",
    expect.anything(),
  );
});

it("uses the Default remote setting", async () => {
  mockCommands.getRemotes.mockResolvedValue(
    ok([
      { name: "origin", url: "" },
      { name: "work", url: "" },
    ]),
  );
  const { settingsData } = usePreferencesStore.getState();
  usePreferencesStore.setState({
    settingsData: {
      ...settingsData,
      git: { ...settingsData.git, defaultRemote: "work" },
    },
  });
  await run("push");
  usePreferencesStore.setState({ settingsData });
  expect(mockCommands.pushToRemote).toHaveBeenCalledWith(
    "work",
    expect.anything(),
  );
});

it("does not start a second sync while one is running", async () => {
  let finish!: (v: typeof pushed) => void;
  mockCommands.pushToRemote.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const pushButton = useToolbarRegistry.getState().items.get("ext:sync:push");

  const first = pushButton?.execute();
  await vi.waitFor(() => expect(mockCommands.pushToRemote).toHaveBeenCalled());
  expect(pushButton?.isLoading?.()).toBe(true);
  await run("push"); // double click, or the palette
  await run("pull");
  finish(pushed);
  await first;

  expect(mockCommands.pushToRemote).toHaveBeenCalledTimes(1);
  expect(mockCommands.pullFromRemote).not.toHaveBeenCalled();
  expect(toasts()).toContain("info: Wait for the running push to finish");
  expect(pushButton?.isLoading?.()).toBe(false);
});

it("offers to cancel a sync that takes long", async () => {
  vi.useFakeTimers();
  mockCommands.cancelSync.mockResolvedValue(ok(null));
  mockCommands.fetchFromRemote.mockReturnValue(
    new Promise((resolve) => {
      mockCommands.cancelSync.mockImplementation(async () =>
        resolve(err({ type: "OperationFailed", message: "Cancelled" })),
      );
    }),
  );
  const { items } = useToolbarRegistry.getState();
  const cancel = items.get("ext:sync:cancel");

  const fetching = run("fetch");
  await vi.advanceTimersByTimeAsync(1000);
  expect(cancel?.when?.()).toBe(false);
  await vi.advanceTimersByTimeAsync(3000);
  expect(cancel?.when?.()).toBe(true);
  await cancel?.execute();
  await fetching;
  vi.useRealTimers();

  expect(toasts()).toEqual(["info: Cancelled the fetch"]);
  expect(cancel?.when?.()).toBe(false);
});

it.each([
  [null, "Pull", "Push"],
  [{ ahead: 0, behind: 0, upstream: "origin/main" }, "Pull", "Push"],
  [{ ahead: 3, behind: 2, upstream: "origin/main" }, "Pull 2", "Push 3"],
  [{ ahead: 0, behind: 0, upstream: null }, "Pull", "Publish"],
])("says what there is to sync: %o", (branchSync, pull, push) => {
  useGitOpsStore.setState({ branchSync });
  const status = (id: string) =>
    useToolbarRegistry.getState().items.get(`ext:sync:${id}`)?.status?.();
  expect(status("pull")).toMatchObject({ label: pull });
  expect(status("push")).toMatchObject({ label: push });
  // Calm when there is nothing to do.
  expect(!!status("push")?.highlight).toBe(push !== "Push");
  expect(!!status("pull")?.highlight).toBe(pull !== "Pull");
});

it("tells the store about a sync started from the palette", async () => {
  mockCommands.pullFromRemote.mockImplementation(async () => {
    expect(useGitOpsStore.getState().syncOperation).toBe("pull");
    return pushed;
  });
  await run("pull");
  expect(mockCommands.pullFromRemote).toHaveBeenCalled();
  expect(useGitOpsStore.getState().syncOperation).toBeNull();
});

it("tells how far a long push is on its button", async () => {
  const label = () =>
    useToolbarRegistry.getState().items.get("ext:sync:push")?.status?.().label;
  const usual = label();
  const now = vi.spyOn(Date, "now").mockReturnValue(0);
  let finish = (_: unknown) => {};
  mockCommands.pushToRemote.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const push = run("push");
  await vi.waitFor(() => expect(mockCommands.pushToRemote).toHaveBeenCalled());
  const channel = mockCommands.pushToRemote.mock.calls[0][1];
  const send = (current: number) =>
    channel.onmessage({
      event: "transferring",
      data: { current, total: 200, bytes: 9 },
    });

  send(10);
  expect(label()).toBe(usual);
  now.mockReturnValue(5_000);
  send(84);
  expect(label()).toBe("Transferring 42%");

  finish(pushed);
  await push;
  expect(label()).toBe(usual);
  now.mockRestore();
});

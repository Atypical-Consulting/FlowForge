import { getCommandById } from "@/framework/command-palette/commandRegistry";
import { ExtensionAPI } from "@/framework/extension-system/ExtensionAPI";
import { useToolbarRegistry } from "@/framework/extension-system/toolbarRegistry";
import { useToastStore } from "@/framework/stores/toast";
import { err, ok } from "../../../core/test-utils/mocks/tauri-commands";

const mockCommands = vi.hoisted(() => ({
  pushToRemote: vi.fn(),
  pullFromRemote: vi.fn(),
  fetchFromRemote: vi.fn(),
  getRemotes: vi.fn(),
  stageAll: vi.fn(),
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

it("reports a failed Stage All as a failure", async () => {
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

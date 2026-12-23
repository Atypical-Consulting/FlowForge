import { commands } from "@/bindings";
import { useExtensionHost } from "@/framework/extension-system/ExtensionHost";
import type { ExtensionInfo } from "@/framework/extension-system/types";
import { getNavigationActor } from "@/framework/layout/navigation/context";
import { useToastStore } from "@/framework/stores/toast";
import { useGitOpsStore } from "../../../stores/domain/git-ops";
import {
  createRepoStatus,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../test-utils";
import { ExtensionDetailBlade } from "../../extension-detail/ExtensionDetailBlade";
import { ExtensionCard } from "../components/ExtensionCard";
import { ExtensionManagerBlade } from "../ExtensionManagerBlade";

const extension = {
  id: "demo",
  name: "Demo",
  version: "1.0.0",
  status: "discovered",
  trustLevel: "sandboxed",
  manifest: { id: "demo", name: "Demo", version: "1.0.0", apiVersion: "1" },
} as ExtensionInfo;

beforeEach(() => {
  useExtensionHost.setState({ extensions: new Map([["demo", extension]]) });
  getNavigationActor().send({ type: "RESET_STACK" });
});

it("leaves the keys pressed on the switch to the switch", () => {
  render(<ExtensionCard extension={extension} />);
  // fireEvent returns false when the default action (the click) is prevented
  const kept = fireEvent.keyDown(screen.getByRole("switch"), { key: "Enter" });
  expect(kept).toBe(true);
  expect(getNavigationActor().getSnapshot().context.bladeStack).toHaveLength(1);
});

it.each([
  ["list", () => <ExtensionCard extension={extension} />],
  ["page", () => <ExtensionDetailBlade extensionId="demo" />],
])("does not announce a failed activation as enabled (%s)", async (_, ui) => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { registerBuiltIn, deactivateExtension } = useExtensionHost.getState();
  const activate = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValue(new Error("boom"));
  await registerBuiltIn({ ...extension, activate });
  await deactivateExtension("demo");
  render(ui());
  fireEvent.click(screen.getByRole("switch"));
  await waitFor(() =>
    expect(useExtensionHost.getState().extensions.get("demo")?.status).toBe(
      "error",
    ),
  );
  await waitFor(() => expect(useToastStore.getState().toasts).not.toEqual([]));
  const messages = useToastStore.getState().toasts.map((t) => t.message);
  expect(messages.join()).toContain("failed to activate");
  expect(messages.join()).not.toContain("enabled");
});

it("uninstalls from the extension's page and leaves it", async () => {
  const uninstall = vi
    .spyOn(commands, "extensionUninstall")
    .mockResolvedValue({ status: "ok", data: null });
  useExtensionHost.setState({ discoverExtensions: vi.fn(async () => {}) });
  useGitOpsStore.setState({
    repoStatus: createRepoStatus({ repoPath: "/repo" }),
  });
  const actor = getNavigationActor();
  actor.send({
    type: "PUSH_BLADE",
    bladeType: "extension-detail",
    title: "Demo",
    props: { extensionId: "demo" },
  });
  render(<ExtensionDetailBlade extensionId="demo" />);
  fireEvent.click(screen.getByRole("button", { name: "Uninstall Demo" }));
  await waitFor(() =>
    expect(actor.getSnapshot().context.bladeStack).toHaveLength(1),
  );
  expect(uninstall).toHaveBeenCalledWith("demo", "/repo/.flowforge/extensions");
});

it("offers to install nothing, and calls nothing trusted that does not run", () => {
  const found = { ...extension, status: "error", trustLevel: "user-trusted" };
  useExtensionHost.setState({
    extensions: new Map([["demo", found as ExtensionInfo]]),
  });
  render(<ExtensionManagerBlade />);
  expect(screen.getByText(/only runs its built-in/)).toBeVisible();
  expect(screen.queryByRole("button", { name: /^Install/ })).toBeNull();
  render(<ExtensionDetailBlade extensionId="demo" />);
  expect(screen.queryByText(/trusted/i)).toBeNull();
});

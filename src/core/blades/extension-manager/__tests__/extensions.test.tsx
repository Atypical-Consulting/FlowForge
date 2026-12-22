import { useExtensionHost } from "@/framework/extension-system/ExtensionHost";
import type { ExtensionInfo } from "@/framework/extension-system/types";
import { getNavigationActor } from "@/framework/layout/navigation/context";
import { useToastStore } from "@/framework/stores/toast";
import { fireEvent, render, screen, waitFor } from "../../../test-utils";
import { ExtensionDetailBlade } from "../../extension-detail/ExtensionDetailBlade";
import { ExtensionCard } from "../components/ExtensionCard";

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
  render(ui()); // jsdom cannot load the extension's file
  fireEvent.click(screen.getByRole("switch"));
  await waitFor(() =>
    expect(useExtensionHost.getState().extensions.get("demo")?.status).toBe(
      "error",
    ),
  );
  await waitFor(() => expect(screen.getByText(/Demo/)).toBeInTheDocument());
  const messages = useToastStore.getState().toasts.map((t) => t.message);
  expect(messages.join()).toContain("failed to activate");
  expect(messages.join()).not.toContain("enabled");
});

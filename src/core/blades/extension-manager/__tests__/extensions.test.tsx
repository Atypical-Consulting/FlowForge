import { useExtensionHost } from "@/framework/extension-system/ExtensionHost";
import type { ExtensionInfo } from "@/framework/extension-system/types";
import { getNavigationActor } from "@/framework/layout/navigation/context";
import { fireEvent, render, screen } from "../../../test-utils";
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

import { useExtensionHost } from "@/framework/extension-system/ExtensionHost";
import type { ExtensionInfo } from "@/framework/extension-system/types";
import { toast } from "@/framework/stores/toast";

export async function toggleExtension({ id, name, status }: ExtensionInfo) {
  const { activateExtension, deactivateExtension } =
    useExtensionHost.getState();
  try {
    if (status === "active") {
      await deactivateExtension(id);
      toast.info(`${name} disabled`);
      return;
    }
    await activateExtension(id);
    // A failed activation does not throw: the host announces it by itself.
    if (useExtensionHost.getState().extensions.get(id)?.status === "active") {
      toast.success(`${name} enabled`);
    }
  } catch (e) {
    toast.error(
      `Failed to toggle: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

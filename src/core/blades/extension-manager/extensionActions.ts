import { useExtensionHost } from "@/framework/extension-system/ExtensionHost";
import type { ExtensionInfo } from "@/framework/extension-system/types";
import { toast } from "@/framework/stores/toast";
import { commands } from "../../../bindings";
import { useGitOpsStore } from "../../stores/domain/git-ops";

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

/** Where the open repository keeps its extensions; "" when none is open. */
export function extensionsDirOf(repoPath: string | undefined): string {
  return repoPath ? `${repoPath}/.flowforge/extensions` : "";
}

/** Delete an extension of the open repository. Tells whether it is gone. */
export async function uninstallExtension(id: string): Promise<boolean> {
  const repoPath = useGitOpsStore.getState().repoStatus?.repoPath;
  if (!repoPath) return false;
  try {
    const result = await commands.extensionUninstall(
      id,
      extensionsDirOf(repoPath),
    );
    if (result.status === "error") {
      toast.error(`Uninstall failed: ${result.error}`);
      return false;
    }
    toast.success("Extension uninstalled");
    await useExtensionHost.getState().discoverExtensions(repoPath);
    return true;
  } catch (e) {
    toast.error(
      `Uninstall failed: ${e instanceof Error ? e.message : String(e)}`,
    );
    return false;
  }
}

import { Copy, GitCommitHorizontal, PanelRightOpen } from "lucide-react";
import { lazy } from "react";
import { copyText } from "@/core/lib/copyText";
import type { ExtensionAPI } from "@/framework/extension-system/ExtensionAPI";
import { toast } from "@/framework/stores/toast";
import { commands } from "../../bindings";
import { getErrorMessage } from "../../core/lib/errors";

export async function onActivate(api: ExtensionAPI): Promise<void> {
  // Lazy component import -- loaded on first blade render, not during activation
  const CommitDetailsBlade = lazy(() =>
    import("./blades/CommitDetailsBlade").then((m) => ({
      default: m.CommitDetailsBlade,
    })),
  );

  // Register blade type with coreOverride to preserve existing blade type name
  api.registerBlade({
    type: "commit-details",
    icon: GitCommitHorizontal,
    title: ({ oid }: { oid: string }) => `Commit ${oid.slice(0, 7)}`,
    component: CommitDetailsBlade,
    lazy: true,
    coreOverride: true,
  });

  api.contributeContextMenu({
    id: "open",
    label: "Open details",
    icon: PanelRightOpen,
    location: "commit-list",
    group: "1-commit",
    priority: 100,
    when: (ctx) => !!ctx.actions?.open,
    execute: (ctx) => ctx.actions?.open?.(),
  });

  // Contribute context menu items: Copy SHA, Copy message (commit-list)
  api.contributeContextMenu({
    id: "copy-sha",
    label: "Copy SHA",
    icon: Copy,
    location: "commit-list",
    group: "4-clipboard",
    priority: 100,
    when: (ctx) => !!ctx.commitOid,
    execute: async (ctx) => {
      if (!ctx.commitOid) return;
      if (await copyText(ctx.commitOid))
        toast.success("SHA copied to clipboard");
    },
  });

  api.contributeContextMenu({
    id: "copy-message",
    label: "Copy message",
    icon: Copy,
    location: "commit-list",
    group: "4-clipboard",
    priority: 90,
    when: (ctx) => !!ctx.commitOid,
    execute: async (ctx) => {
      if (!ctx.commitOid) return;
      const result = await commands.getCommitDetails(ctx.commitOid);
      if (result.status === "error") {
        toast.error(
          `Could not read the message: ${getErrorMessage(result.error)}`,
        );
        return;
      }
      if (await copyText(result.data.message.trimEnd()))
        toast.success("Message copied to clipboard");
    },
  });
}

export function onDeactivate(): void {
  // No custom cleanup needed -- api.cleanup() handles all registrations
}

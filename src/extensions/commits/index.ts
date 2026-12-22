import { Copy, GitCommitHorizontal } from "lucide-react";
import { lazy } from "react";
import { copyText } from "@/core/lib/copyText";
import type { ExtensionAPI } from "@/framework/extension-system/ExtensionAPI";
import { toast } from "@/framework/stores/toast";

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

  // Contribute context menu item: Copy SHA (commit-list)
  api.contributeContextMenu({
    id: "copy-sha",
    label: "Copy SHA",
    icon: Copy,
    location: "commit-list",
    group: "clipboard",
    priority: 100,
    when: (ctx) => !!ctx.commitOid,
    execute: async (ctx) => {
      if (!ctx.commitOid) return;
      if (await copyText(ctx.commitOid))
        toast.success("SHA copied to clipboard");
    },
  });
}

export function onDeactivate(): void {
  // No custom cleanup needed -- api.cleanup() handles all registrations
}

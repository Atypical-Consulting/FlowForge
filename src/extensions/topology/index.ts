import { History, Network } from "lucide-react";
import { lazy } from "react";
import type { ExtensionAPI } from "@/framework/extension-system/ExtensionAPI";
import { showHistory } from "../../core/lib/historyNavigation";
import { useGitOpsStore } from "../../core/stores/domain/git-ops";

export async function onActivate(api: ExtensionAPI): Promise<void> {
  // 1. Register blade with coreOverride (preserves "topology-graph" type without ext: prefix)
  const TopologyRootBlade = lazy(() =>
    import("./blades/TopologyRootBlade").then((m) => ({
      default: m.TopologyRootBlade,
    })),
  );

  api.registerBlade({
    type: "topology-graph",
    icon: History,
    title: "History",
    component: TopologyRootBlade,
    singleton: true,
    lazy: true,
    wrapInPanel: false,
    showBack: false,
    coreOverride: true,
  });

  // 2. The same view as the core "Show History" command, for who looks for a graph
  api.registerCommand({
    id: "show-graph",
    title: "Show Commit Graph",
    description: "Show the commits and their branches as a graph",
    category: "Navigation",
    icon: Network,
    keywords: ["topology", "history", "commits"],
    action: () => {
      showHistory();
    },
    enabled: () => !!useGitOpsStore.getState().repoStatus,
  });
}

export function onDeactivate(): void {
  // api.cleanup() handles all unregistrations
}

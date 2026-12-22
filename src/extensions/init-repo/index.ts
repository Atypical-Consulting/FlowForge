import { FolderGit2 } from "lucide-react";
import { lazy } from "react";
import type { ExtensionAPI } from "@/framework/extension-system/ExtensionAPI";
import { openBlade } from "@/framework/layout/bladeOpener";
import { switchRepository } from "../repository/lib/switchRepository";
import { useInitRepoStore } from "./store";

export async function onActivate(api: ExtensionAPI): Promise<void> {
  const InitRepoBlade = lazy(() =>
    import("./blades/InitRepoBlade").then((m) => ({
      default: m.InitRepoBlade,
    })),
  );

  api.registerBlade({
    type: "init-repo",
    icon: FolderGit2,
    title: "Initialize Repository",
    component: InitRepoBlade,
    singleton: true,
    lazy: true,
    coreOverride: true,
  });

  api.registerCommand({
    id: "init-repository",
    title: "Initialize Repository",
    description:
      "Set up a new Git repository with .gitignore templates, README, and initial commit",
    category: "Repository",
    shortcut: "mod+n",
    icon: FolderGit2,
    keywords: ["init", "initialize", "new", "repository", "git", "create"],
    action: async () => {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const { commands } = await import("../../bindings");

      const selected = await open({
        directory: true,
        multiple: false,
        title: "Select folder to initialize",
      });

      if (selected && typeof selected === "string") {
        const isRepo = await commands.isGitRepository(selected);
        const { toast } = await import("@/framework/stores/toast");
        if (isRepo.status === "error") {
          // Not "no repository here" but a real failure (permission,
          // ownership validation, ...): never offer to `git init` over it.
          const { getErrorMessage } = await import("@/core/lib/errors");
          toast.error(
            `Could not open repository: ${getErrorMessage(isRepo.error)}`,
          );
          return;
        }
        if (isRepo.data) {
          toast.info("This folder is already a Git repository", {
            label: "Open",
            onClick: () => {
              switchRepository(selected).catch((e) =>
                toast.error(`Could not open repository: ${e.message}`),
              );
            },
          });
        } else {
          openBlade("init-repo", { directoryPath: selected });
        }
      }
    },
  });

  // Synchronous on purpose: a late dynamic import would reset the store after
  // a re-activation, and would still be resolving when the tests tear down.
  api.onDispose(() => useInitRepoStore.getState().reset());
}

export function onDeactivate(): void {
  // No custom cleanup needed -- api.cleanup() handles all unregistrations
}

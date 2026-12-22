import { FileText, GitCommitHorizontal } from "lucide-react";
import { lazy } from "react";
import type { ExtensionAPI } from "@/framework/extension-system/ExtensionAPI";
import { openBlade } from "@/framework/layout/bladeOpener";
import {
  isRepositoryOpen,
  useGitOpsStore as useRepositoryStore,
} from "../../core/stores/domain/git-ops";
import { useConventionalStore } from "./store";

export async function onActivate(api: ExtensionAPI): Promise<void> {
  // Lazy component imports -- loaded on first blade render, not during activation
  const ConventionalCommitBlade = lazy(() =>
    import("./blades/conventional-commit/ConventionalCommitBlade").then(
      (m) => ({
        default: m.ConventionalCommitBlade,
      }),
    ),
  );
  const ChangelogBlade = lazy(() =>
    import("./blades/changelog/ChangelogBlade").then((m) => ({
      default: m.ChangelogBlade,
    })),
  );

  // Register blade types with coreOverride to preserve existing blade type names
  api.registerBlade({
    type: "conventional-commit",
    icon: GitCommitHorizontal,
    title: "Conventional Commit",
    component: ConventionalCommitBlade,
    lazy: true,
    singleton: true,
    coreOverride: true,
  });

  api.registerBlade({
    type: "changelog",
    icon: FileText,
    title: "Generate Changelog",
    component: ChangelogBlade,
    lazy: true,
    singleton: true,
    coreOverride: true,
  });

  // Contribute toolbar action for changelog
  api.contributeToolbar({
    id: "changelog",
    label: "Changelog",
    icon: FileText,
    group: "views",
    priority: 30,
    when: isRepositoryOpen,
    execute: () => {
      openBlade("changelog", {} as Record<string, never>);
    },
  });

  // Register command palette entries
  api.registerCommand({
    id: "generate-changelog",
    title: "Generate Changelog",
    description: "Generate a changelog from conventional commits",
    category: "Repository",
    icon: FileText,
    action: () => {
      openBlade("changelog", {} as Record<string, never>);
    },
    enabled: () => !!useRepositoryStore.getState().repoStatus,
  });

  api.registerCommand({
    id: "open-conventional-commit",
    title: "Open Conventional Commit Composer",
    category: "Repository",
    action: () => {
      openBlade("conventional-commit", {} as Record<string, never>);
    },
    enabled: () => !!useRepositoryStore.getState().repoStatus,
  });

  // Reset CC store when extension is disabled -- prevents ghost state on re-enable
  api.onDispose(() => {
    useConventionalStore.getState().reset();
  });
}

export function onDeactivate(): void {
  // No custom cleanup needed -- api.cleanup() handles all blade unregistrations
}

import { listen } from "@tauri-apps/api/event";
import { FolderOpen, FolderTree, GitFork, RefreshCw, X } from "lucide-react";
import { lazy } from "react";
import type { ExtensionAPI } from "@/framework/extension-system/ExtensionAPI";
import { openBlade } from "@/framework/layout/bladeOpener";
import { toast } from "@/framework/stores/toast";
import { BladeBreadcrumb } from "../../core/blades/_shared/BladeBreadcrumb";
import { queryClient } from "../../core/lib/queryClient";
import { refreshRepositoryState } from "../../core/lib/repositoryRefresh";
import {
  isRepositoryOpen,
  useGitOpsStore as useRepositoryStore,
} from "../../core/stores/domain/git-ops";

export async function onActivate(api: ExtensionAPI): Promise<void> {
  // Lazy component import
  const RepoBrowserBlade = lazy(() =>
    import("./blades/RepoBrowserBlade").then((m) => ({
      default: m.RepoBrowserBlade,
    })),
  );

  // ── Blade registration ──────────────────────────────────────────────
  api.registerBlade({
    type: "repo-browser",
    icon: FolderTree,
    title: (props: { path?: string }) => {
      if (!props.path) return "Repository Browser";
      return props.path.split("/").pop() || "Repository Browser";
    },
    component: RepoBrowserBlade,
    lazy: true,
    singleton: true,
    coreOverride: true,
    renderTitleContent: (props: { path?: string }) => (
      <BladeBreadcrumb path={props.path || ""} />
    ),
  });

  // ── File viewers and browser ────────────────────────────────────────
  // They show HEAD (or the working tree): re-read what is on screen when a
  // commit, a checkout or another program changes it.
  const unlisten = await listen("repository-changed", () => {
    queryClient.invalidateQueries({ queryKey: ["repoFile"] });
    queryClient.invalidateQueries({ queryKey: ["repoFiles"] });
  });
  api.onDispose(() => unlisten());

  // ── Commands ────────────────────────────────────────────────────────
  api.registerCommand({
    id: "open-repository",
    title: "Open Repository",
    description: "Open a local Git repository",
    category: "Repository",
    shortcut: "mod+o",
    icon: FolderOpen,
    action: () => {
      document.dispatchEvent(new CustomEvent("open-repository-dialog"));
    },
  });

  api.registerCommand({
    id: "close-repository",
    title: "Close Repository",
    description: "Close the current repository",
    category: "Repository",
    icon: X,
    action: () => {
      useRepositoryStore.getState().closeRepository();
    },
    enabled: () => !!useRepositoryStore.getState().repoStatus,
  });

  api.registerCommand({
    id: "clone-repository",
    title: "Clone Repository",
    description: "Clone a remote Git repository",
    category: "Repository",
    shortcut: "mod+shift+o",
    icon: GitFork,
    action: () => {
      document.dispatchEvent(new CustomEvent("clone-repository-dialog"));
    },
  });

  api.registerCommand({
    id: "refresh-all",
    title: "Refresh All",
    description:
      "Refresh status, branches, stashes, tags, history and gitflow state",
    category: "Repository",
    icon: RefreshCw,
    action: () => {
      // Shared post-mutation refresh: repo status (header branch), both
      // branch lists, gitflow, undo, tags, stashes, graph + query invalidation.
      refreshRepositoryState().catch((e) => {
        console.error("Refresh All failed:", e);
      });
    },
    enabled: () => !!useRepositoryStore.getState().repoStatus,
  });

  api.registerCommand({
    id: "browse-files",
    title: "Browse Repository Files",
    description: "Look through the files of the current commit",
    category: "Repository",
    icon: FolderTree,
    keywords: ["repository browser", "tree"],
    action: () => openBlade("repo-browser", {} as Record<string, never>),
    enabled: isRepositoryOpen,
  });

  api.registerCommand({
    id: "reveal",
    title: "Reveal in File Manager",
    description: "Show the repository folder in Finder, Explorer or Files",
    category: "Repository",
    icon: FolderOpen,
    keywords: ["finder", "explorer", "folder"],
    action: async () => {
      try {
        const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
        const repoPath = useRepositoryStore.getState().repoStatus?.repoPath;
        if (repoPath) await revealItemInDir(repoPath);
      } catch (e) {
        toast.error(
          `Failed to reveal: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    },
    enabled: isRepositoryOpen,
  });
}

export function onDeactivate(): void {
  // No custom cleanup needed -- api.cleanup() handles all registrations
}

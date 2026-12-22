import { useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { useSelector } from "@xstate/react";
import { Suspense, useCallback, useEffect } from "react";
import "./core/workflows";
import "./core/commands";
import "./core/commands/toolbar-actions";
import "./core/blades/_discovery";
import { gitHookBus } from "@/core/services/gitHookBus";
import { CommandPalette } from "@/framework/command-palette/components";
import { ExtensionAPI } from "@/framework/extension-system/ExtensionAPI";
import { BladeRenderer } from "@/framework/layout/BladeRenderer";
import { useBladeRegistry } from "@/framework/layout/bladeRegistry";
import {
  NavigationProvider,
  useNavigationActorRef,
} from "@/framework/layout/navigation/context";
import { selectBladeStack } from "@/framework/layout/navigation/selectors";
import { commands as tauriCommands } from "./bindings";
import { Header } from "./core/components/Header";
import { RepositoryView } from "./core/components/RepositoryView";
import { ConfirmDialogHost } from "./core/components/ui/ConfirmDialogHost";
import { ContextMenuPortal } from "./core/components/ui/ContextMenu";
import { StatusBar } from "./core/components/ui/StatusBar";
import { ToastContainer } from "./core/components/ui/ToastContainer";
import { useKeyboardShortcuts } from "./core/hooks/useKeyboardShortcuts";
import { installNativeContextMenuGuard } from "./core/lib/nativeContextMenu";
import { modKeyLabel } from "./core/lib/platform";
import {
  containsGitDirPath,
  invalidateRepositoryQueries,
  refreshRepositoryState,
} from "./core/lib/repositoryRefresh";
import { showTopologyView } from "./core/lib/topologyNavigation";
import { applyWindowDecorations } from "./core/lib/windowDecorations";
import { getMergeActor } from "./core/machines/merge";
import {
  useGitOpsStore,
  useGitOpsStore as useRepositoryStore,
  useGitOpsStore as useUndoStore,
} from "./core/stores/domain/git-ops";
import {
  usePreferencesStore as useBranchMetadataStore,
  usePreferencesStore as useNavigationStore,
  usePreferencesStore as useReviewChecklistStore,
  usePreferencesStore as useSettingsStore,
  usePreferencesStore as useThemeStore,
} from "./core/stores/domain/preferences";
import { configureExtensionHost, useExtensionHost } from "./extensions";
import {
  onActivate as branchesExtActivate,
  onDeactivate as branchesExtDeactivate,
} from "./extensions/branches";
import {
  onActivate as commitsExtActivate,
  onDeactivate as commitsExtDeactivate,
} from "./extensions/commits";
import {
  onActivate as conflictActivate,
  onDeactivate as conflictDeactivate,
} from "./extensions/conflict-resolution";
import {
  onActivate as ccActivate,
  onDeactivate as ccDeactivate,
} from "./extensions/conventional-commits";
import {
  onActivate as diffExtActivate,
  onDeactivate as diffExtDeactivate,
} from "./extensions/diff";
import {
  onActivate as insightsActivate,
  onDeactivate as insightsDeactivate,
} from "./extensions/git-insights";
import {
  onActivate as gitflowActivate,
  onDeactivate as gitflowDeactivate,
} from "./extensions/gitflow";
import {
  onActivate as githubActivate,
  onDeactivate as githubDeactivate,
} from "./extensions/github";
import {
  onActivate as initRepoActivate,
  onDeactivate as initRepoDeactivate,
} from "./extensions/init-repo";
import {
  onActivate as repositoryExtActivate,
  onDeactivate as repositoryExtDeactivate,
} from "./extensions/repository";
import {
  onActivate as stashExtActivate,
  onDeactivate as stashExtDeactivate,
} from "./extensions/stash";
import {
  onActivate as syncExtActivate,
  onDeactivate as syncExtDeactivate,
} from "./extensions/sync";
import {
  onActivate as tagsExtActivate,
  onDeactivate as tagsExtDeactivate,
} from "./extensions/tags";
import {
  onActivate as topologyActivate,
  onDeactivate as topologyDeactivate,
} from "./extensions/topology";
import {
  onActivate as viewer3dActivate,
  onDeactivate as viewer3dDeactivate,
} from "./extensions/viewer-3d";
import {
  onActivate as viewerCodeActivate,
  onDeactivate as viewerCodeDeactivate,
} from "./extensions/viewer-code";
import {
  onActivate as viewerImageActivate,
  onDeactivate as viewerImageDeactivate,
} from "./extensions/viewer-image";
import {
  onActivate as viewerMarkdownActivate,
  onDeactivate as viewerMarkdownDeactivate,
} from "./extensions/viewer-markdown";
import {
  onActivate as viewerNupkgActivate,
  onDeactivate as viewerNupkgDeactivate,
} from "./extensions/viewer-nupkg";
import {
  onActivate as viewerPlaintextActivate,
  onDeactivate as viewerPlaintextDeactivate,
} from "./extensions/viewer-plaintext";
import {
  onActivate as welcomeActivate,
  onDeactivate as welcomeDeactivate,
} from "./extensions/welcome-screen";
import {
  onActivate as worktreesActivate,
  onDeactivate as worktreesDeactivate,
} from "./extensions/worktrees";

// Configure ExtensionHost with Tauri-specific discovery
configureExtensionHost({
  discoverExtensions: async (path: string) => {
    const result = await tauriCommands.discoverExtensions(path);
    return result;
  },
});

// Inject Git operation bus so extension hooks work
ExtensionAPI.setOperationBus(gitHookBus);

function WelcomeFallback() {
  const { openRepository } = useGitOpsStore();
  const actorRef = useNavigationActorRef();
  const bladeStack = useSelector(actorRef, selectBladeStack);
  const pushedBlade =
    bladeStack.length > 1 ? bladeStack[bladeStack.length - 1] : null;

  const openDialog = useCallback(async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const { commands } = await import("./bindings");
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Open Git Repository",
    });
    if (selected && typeof selected === "string") {
      const isRepo = await commands.isGitRepository(selected);
      // Only a positive "not a repository" answer is skipped here; a real
      // error (permission, ownership validation, ...) still goes through the
      // real open so its cause surfaces in the store's `repoError`.
      if (isRepo.status === "ok" && !isRepo.data) return;
      if (isRepo.status === "error") {
        console.error("Could not inspect repository:", isRepo.error);
      }
      await openRepository(selected).catch((e) =>
        console.error("Failed to open repository:", e),
      );
    }
  }, [openRepository]);

  useEffect(() => {
    const handler = () => openDialog();
    document.addEventListener("open-repository-dialog", handler);
    return () =>
      document.removeEventListener("open-repository-dialog", handler);
  }, [openDialog]);

  // Render blades pushed via command palette / toolbar (e.g. Extension Manager, Settings)
  if (pushedBlade) {
    return (
      <div className="h-[calc(100vh-3.5rem)] bg-ctp-base">
        <BladeRenderer
          blade={pushedBlade}
          goBack={() => actorRef.send({ type: "POP_BLADE" })}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-center min-h-[calc(100vh-3.5rem)] gap-4 bg-ctp-base">
      <p className="text-ctp-subtext0">
        Press{" "}
        <kbd className="px-1.5 py-0.5 bg-ctp-surface0 rounded text-ctp-subtext1 font-mono text-xs">
          {modKeyLabel}+O
        </kbd>{" "}
        to open a repository
      </p>
    </div>
  );
}

function WelcomeScreen() {
  const registration = useBladeRegistry((s) => s.items.get("welcome-screen"));

  if (!registration) {
    return <WelcomeFallback />;
  }

  const WelcomeComponent = registration.component;
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center min-h-[calc(100vh-3.5rem)] bg-ctp-base">
          <p className="text-ctp-subtext0">Loading...</p>
        </div>
      }
    >
      <WelcomeComponent />
    </Suspense>
  );
}

function App() {
  const queryClient = useQueryClient();
  const repoPath = useRepositoryStore((s) => s.repoStatus?.repoPath);
  const initTheme = useThemeStore((s) => s.initTheme);
  const initSettings = useSettingsStore((s) => s.initSettings);
  const initNavigation = useNavigationStore((s) => s.initNavigation);
  const initMetadata = useBranchMetadataStore((s) => s.initMetadata);
  const initChecklist = useReviewChecklistStore((s) => s.initChecklist);
  const initDiffPreferences = useSettingsStore((s) => s.initDiffPreferences);
  const initLayout = useSettingsStore((s) => s.initLayout);
  const adoptOpenRepository = useRepositoryStore((s) => s.adoptOpenRepository);
  const loadUndoInfo = useUndoStore((s) => s.loadUndoInfo);
  const discoverExtensions = useExtensionHost((s) => s.discoverExtensions);
  const activateAll = useExtensionHost((s) => s.activateAll);
  const deactivateAll = useExtensionHost((s) => s.deactivateAll);
  const registerBuiltIn = useExtensionHost((s) => s.registerBuiltIn);

  // Register global keyboard shortcuts
  useKeyboardShortcuts();

  // Suppress the WebView's native context menu app-wide (its "Reload" entry
  // reloads the SPA and loses state). See nativeContextMenu.ts for the
  // editable-element and Shift+RightClick (dev only) escape hatches.
  useEffect(() => installNativeContextMenuGuard(), []);

  // Initialize theme, settings, navigation, and branch metadata on mount
  useEffect(() => {
    // The Rust side keeps its repository across a webview reload; adopt it
    // instead of showing the welcome screen with a repository-aware toolbar.
    adoptOpenRepository();
    initTheme();
    initSettings().then(() => {
      const { settingsData: settings } = useSettingsStore.getState();
      // Resolve the title bar preference once settings are hydrated: "auto"
      // keeps the Rust detection, "always"/"never" override it.
      applyWindowDecorations(settings.window.decorations).catch((e) => {
        console.error("Failed to apply window decorations:", e);
      });
      const defaultTab = settings.general.defaultTab;
      if (defaultTab === "topology" || defaultTab === "history") {
        showTopologyView(defaultTab === "history" ? "history" : "graph");
      }
    });
    initNavigation();
    initMetadata();
    initChecklist();
    initDiffPreferences();
    initLayout();

    // Register built-in extensions
    registerBuiltIn({
      id: "viewer-code",
      name: "Code Viewer",
      version: "1.0.0",
      activate: viewerCodeActivate,
      deactivate: viewerCodeDeactivate,
    });

    registerBuiltIn({
      id: "viewer-markdown",
      name: "Markdown Viewer",
      version: "1.0.0",
      activate: viewerMarkdownActivate,
      deactivate: viewerMarkdownDeactivate,
    });

    registerBuiltIn({
      id: "viewer-3d",
      name: "3D Model Viewer",
      version: "1.0.0",
      activate: viewer3dActivate,
      deactivate: viewer3dDeactivate,
    });

    registerBuiltIn({
      id: "conventional-commits",
      name: "Conventional Commits",
      version: "1.0.0",
      activate: ccActivate,
      deactivate: ccDeactivate,
    });

    registerBuiltIn({
      id: "gitflow",
      name: "Gitflow",
      version: "1.0.0",
      activate: gitflowActivate,
      deactivate: gitflowDeactivate,
    });

    registerBuiltIn({
      id: "worktrees",
      name: "Worktrees",
      version: "1.0.0",
      activate: worktreesActivate,
      deactivate: worktreesDeactivate,
    });

    registerBuiltIn({
      id: "init-repo",
      name: "Init Repository",
      version: "1.0.0",
      activate: initRepoActivate,
      deactivate: initRepoDeactivate,
    });

    registerBuiltIn({
      id: "topology",
      name: "Topology Graph",
      version: "1.0.0",
      activate: topologyActivate,
      deactivate: topologyDeactivate,
    });

    registerBuiltIn({
      id: "github",
      name: "GitHub Integration",
      version: "1.0.0",
      activate: githubActivate,
      deactivate: githubDeactivate,
    });

    registerBuiltIn({
      id: "viewer-image",
      name: "Image Viewer",
      version: "1.0.0",
      activate: viewerImageActivate,
      deactivate: viewerImageDeactivate,
    });

    registerBuiltIn({
      id: "viewer-nupkg",
      name: "NuGet Package Viewer",
      version: "1.0.0",
      activate: viewerNupkgActivate,
      deactivate: viewerNupkgDeactivate,
    });

    registerBuiltIn({
      id: "viewer-plaintext",
      name: "Plain Text Viewer",
      version: "1.0.0",
      activate: viewerPlaintextActivate,
      deactivate: viewerPlaintextDeactivate,
    });

    registerBuiltIn({
      id: "welcome-screen",
      name: "Welcome Screen",
      version: "1.0.0",
      activate: welcomeActivate,
      deactivate: welcomeDeactivate,
    });

    registerBuiltIn({
      id: "conflict-resolution",
      name: "Conflict Resolution",
      version: "1.0.0",
      activate: conflictActivate,
      deactivate: conflictDeactivate,
    });

    registerBuiltIn({
      id: "git-insights",
      name: "Git Insights Dashboard",
      version: "1.0.0",
      activate: insightsActivate,
      deactivate: insightsDeactivate,
    });

    registerBuiltIn({
      id: "repository",
      name: "Repository",
      version: "1.0.0",
      activate: repositoryExtActivate,
      deactivate: repositoryExtDeactivate,
    });

    registerBuiltIn({
      id: "branches",
      name: "Branches",
      version: "1.0.0",
      activate: branchesExtActivate,
      deactivate: branchesExtDeactivate,
    });

    registerBuiltIn({
      id: "sync",
      name: "Sync",
      version: "1.0.0",
      activate: syncExtActivate,
      deactivate: syncExtDeactivate,
    });

    registerBuiltIn({
      id: "diff",
      name: "Diff",
      version: "1.0.0",
      activate: diffExtActivate,
      deactivate: diffExtDeactivate,
    });

    registerBuiltIn({
      id: "commits",
      name: "Commits",
      version: "1.0.0",
      activate: commitsExtActivate,
      deactivate: commitsExtDeactivate,
    });

    registerBuiltIn({
      id: "stash",
      name: "Stash",
      version: "1.0.0",
      activate: stashExtActivate,
      deactivate: stashExtDeactivate,
    });

    registerBuiltIn({
      id: "tags",
      name: "Tags",
      version: "1.0.0",
      activate: tagsExtActivate,
      deactivate: tagsExtDeactivate,
    });
  }, [
    adoptOpenRepository,
    initTheme,
    initSettings,
    initNavigation,
    initMetadata,
    initChecklist,
    initDiffPreferences,
    initLayout,
    registerBuiltIn,
  ]);

  // Discover and activate extensions when a repository is opened
  useEffect(() => {
    // Guard against a stale discovery resolving after this effect run has been
    // torn down (e.g. rapid repository switch). Without it, the late
    // `.then(activateAll)` could re-activate extensions for a closed/superseded
    // repo after cleanup already ran.
    let cancelled = false;

    if (repoPath) {
      // Repository opened -- discover and activate extensions
      discoverExtensions(repoPath).then(() => {
        if (!cancelled) {
          activateAll();
        }
      });
    } else {
      // Repository closed -- deactivate all extensions
      deactivateAll();
    }

    return () => {
      // Cleanup on unmount or before re-running (handles repo switch)
      cancelled = true;
      deactivateAll();
    };
  }, [repoPath, discoverExtensions, activateAll, deactivateAll]);

  // Listen for file watcher events
  useEffect(() => {
    if (!repoPath) return;

    const unlisten = listen<{ paths: string[] }>(
      "repository-changed",
      (event) => {
        const { paths } = event.payload;
        console.log("Repository changed:", paths);

        // A merge can be aborted, resolved or committed from outside the app:
        // let the merge machine re-check the repository's real state.
        getMergeActor().send({ type: "REPOSITORY_CHANGED" });

        if (containsGitDirPath(paths)) {
          // HEAD or a ref moved (branch switch/create/delete, fetch, tag...),
          // possibly from outside the app: refresh the store-backed state too
          // (header branch, branch list, gitflow status), not just the queries.
          refreshRepositoryState(queryClient).catch((e) => {
            console.error("Failed to refresh repository state:", e);
          });
          return;
        }

        // Working-tree change: invalidate relevant queries to trigger refresh
        invalidateRepositoryQueries(queryClient);

        // Also refresh undo info
        loadUndoInfo();
      },
    );

    return () => {
      unlisten.then((fn) => fn());
    };
  }, [repoPath, queryClient, loadUndoInfo]);

  return (
    <NavigationProvider>
      <div className="flex flex-col h-screen bg-ctp-base text-ctp-text font-sans">
        <Header />
        <main className="flex-1 min-h-0 overflow-hidden">
          {repoPath ? <RepositoryView /> : <WelcomeScreen />}
        </main>
        {repoPath && <StatusBar />}
        <ToastContainer />
        <CommandPalette />
        <ContextMenuPortal />
        <ConfirmDialogHost />
      </div>
    </NavigationProvider>
  );
}

export default App;

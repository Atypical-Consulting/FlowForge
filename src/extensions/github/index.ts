/**
 * GitHub extension entry point.
 *
 * Registers blades, commands, and toolbar actions through ExtensionAPI.
 * All GitHub UI is contributed through the extension system -- zero
 * GitHub-specific code in core UI files.
 */

import { CircleDot, GitPullRequest, GitPullRequestCreate } from "lucide-react";
import { createElement } from "react";
import { GithubIcon } from "@/core/components/icons/GithubIcon";
import type { ExtensionAPI } from "@/framework/extension-system/ExtensionAPI";
import { useToolbarRegistry } from "@/framework/extension-system/toolbarRegistry";
import { openBlade } from "@/framework/layout/bladeOpener";
import { queryClient } from "../../core/lib/queryClient";
import { useGitOpsStore as useRepositoryStore } from "../../core/stores/domain/git-ops";
import {
  cancelGitHubPolling,
  getSelectedRemote,
  useGitHubStore,
} from "./githubStore";

// Module-level unsubscribes for store listeners
let unsubRepoWatch: (() => void) | null = null;
let unsubGitHubWatch: (() => void) | null = null;

// Lazy imports for blade components (avoid circular deps and code splitting)
let GitHubAuthBlade: React.ComponentType<any> | null = null;
let GitHubAccountBlade: React.ComponentType<any> | null = null;
let GitHubStatusButton: React.ComponentType<any> | null = null;
let PullRequestListBlade: React.ComponentType<any> | null = null;
let PullRequestDetailBlade: React.ComponentType<any> | null = null;
let IssueListBlade: React.ComponentType<any> | null = null;
let IssueDetailBlade: React.ComponentType<any> | null = null;
let CreatePullRequestBlade: React.ComponentType<any> | null = null;

async function ensureComponents(): Promise<void> {
  if (!GitHubAuthBlade) {
    const authMod = await import("./blades/GitHubAuthBlade");
    GitHubAuthBlade = authMod.GitHubAuthBlade;
  }
  if (!GitHubAccountBlade) {
    const accountMod = await import("./blades/GitHubAccountBlade");
    GitHubAccountBlade = accountMod.GitHubAccountBlade;
  }
  if (!GitHubStatusButton) {
    const statusMod = await import("./components/GitHubStatusButton");
    GitHubStatusButton = statusMod.GitHubStatusButton;
  }
  if (!PullRequestListBlade) {
    const mod = await import("./blades/PullRequestListBlade");
    PullRequestListBlade = mod.PullRequestListBlade;
  }
  if (!PullRequestDetailBlade) {
    const mod = await import("./blades/PullRequestDetailBlade");
    PullRequestDetailBlade = mod.PullRequestDetailBlade;
  }
  if (!IssueListBlade) {
    const mod = await import("./blades/IssueListBlade");
    IssueListBlade = mod.IssueListBlade;
  }
  if (!IssueDetailBlade) {
    const mod = await import("./blades/IssueDetailBlade");
    IssueDetailBlade = mod.IssueDetailBlade;
  }
  if (!CreatePullRequestBlade) {
    const mod = await import("./blades/CreatePullRequestBlade");
    CreatePullRequestBlade = mod.CreatePullRequestBlade;
  }
}

export async function onActivate(api: ExtensionAPI): Promise<void> {
  // Ensure all components are loaded before registration
  await ensureComponents();

  // Register blades
  api.registerBlade({
    type: "sign-in",
    title: "GitHub Sign In",
    component: GitHubAuthBlade!,
    singleton: true,
    wrapInPanel: true,
    showBack: true,
  });

  api.registerBlade({
    type: "account",
    title: "GitHub Account",
    component: GitHubAccountBlade!,
    singleton: true,
    wrapInPanel: true,
    showBack: true,
  });

  api.registerBlade({
    type: "pull-requests",
    title: "Pull Requests",
    component: PullRequestListBlade!,
    singleton: true,
    wrapInPanel: true,
    showBack: true,
  });

  api.registerBlade({
    type: "pull-request",
    title: "Pull Request",
    component: PullRequestDetailBlade!,
    singleton: false,
    wrapInPanel: true,
    showBack: true,
  });

  api.registerBlade({
    type: "issues",
    title: "Issues",
    component: IssueListBlade!,
    singleton: true,
    wrapInPanel: true,
    showBack: true,
  });

  api.registerBlade({
    type: "issue",
    title: "Issue",
    component: IssueDetailBlade!,
    singleton: false,
    wrapInPanel: true,
    showBack: true,
  });

  api.registerBlade({
    type: "create-pr",
    title: "Create Pull Request",
    component: CreatePullRequestBlade!,
    singleton: true,
    wrapInPanel: true,
    showBack: true,
  });

  // Register commands
  api.registerCommand({
    id: "sign-in",
    title: "Sign in to GitHub",
    category: "GitHub",
    icon: GithubIcon,
    action: () => openBlade("ext:github:sign-in", {}),
    enabled: () => !useGitHubStore.getState().isAuthenticated,
  });

  api.registerCommand({
    id: "sign-out",
    title: "Sign out of GitHub",
    category: "GitHub",
    action: () => useGitHubStore.getState().signOut(),
    enabled: () => useGitHubStore.getState().isAuthenticated,
  });

  api.registerCommand({
    id: "open-pull-requests",
    title: "View Pull Requests",
    category: "GitHub",
    icon: GitPullRequest,
    action: () => {
      const remote = getSelectedRemote();
      if (remote)
        openBlade("ext:github:pull-requests", {
          owner: remote.owner,
          repo: remote.repo,
        });
    },
    enabled: () =>
      useGitHubStore.getState().isAuthenticated &&
      useGitHubStore.getState().detectedRemotes.length > 0,
  });

  api.registerCommand({
    id: "open-issues",
    title: "View Issues",
    category: "GitHub",
    icon: CircleDot,
    action: () => {
      const remote = getSelectedRemote();
      if (remote)
        openBlade("ext:github:issues", {
          owner: remote.owner,
          repo: remote.repo,
        });
    },
    enabled: () =>
      useGitHubStore.getState().isAuthenticated &&
      useGitHubStore.getState().detectedRemotes.length > 0,
  });

  api.registerCommand({
    id: "create-pull-request",
    title: "Create Pull Request",
    category: "GitHub",
    icon: GitPullRequestCreate,
    action: () => {
      const remote = getSelectedRemote();
      if (remote)
        openBlade("ext:github:create-pr", {
          owner: remote.owner,
          repo: remote.repo,
        });
    },
    enabled: () => {
      const gh = useGitHubStore.getState();
      return gh.isAuthenticated && gh.detectedRemotes.length > 0;
    },
  });

  // Contribute toolbar
  api.contributeToolbar({
    id: "github-status",
    label: "GitHub",
    icon: GithubIcon,
    group: "app",
    priority: 60,
    execute: () => {
      const { isAuthenticated } = useGitHubStore.getState();
      if (isAuthenticated) {
        openBlade("ext:github:account", {});
      } else {
        openBlade("ext:github:sign-in", {});
      }
    },
    when: () => true,
    renderCustom: (_action, tabIndex) =>
      createElement(GitHubStatusButton!, { tabIndex }),
  });

  api.contributeToolbar({
    id: "open-pull-requests",
    label: "Pull Requests",
    icon: GitPullRequest,
    group: "views",
    priority: 50,
    when: () => {
      const { isAuthenticated, detectedRemotes } = useGitHubStore.getState();
      return isAuthenticated && detectedRemotes.length > 0;
    },
    execute: () => {
      const remote = getSelectedRemote();
      if (remote)
        openBlade("ext:github:pull-requests", {
          owner: remote.owner,
          repo: remote.repo,
        });
    },
  });

  api.contributeToolbar({
    id: "open-issues",
    label: "Issues",
    icon: CircleDot,
    group: "views",
    priority: 45,
    when: () => {
      const { isAuthenticated, detectedRemotes } = useGitHubStore.getState();
      return isAuthenticated && detectedRemotes.length > 0;
    },
    execute: () => {
      const remote = getSelectedRemote();
      if (remote)
        openBlade("ext:github:issues", {
          owner: remote.owner,
          repo: remote.repo,
        });
    },
  });

  api.contributeToolbar({
    id: "create-pr",
    label: "Create Pull Request",
    icon: GitPullRequestCreate,
    group: "views",
    priority: 55,
    when: () => {
      const { isAuthenticated, detectedRemotes } = useGitHubStore.getState();
      const repo = useRepositoryStore.getState();
      return (
        isAuthenticated &&
        detectedRemotes.length > 0 &&
        !!repo.repoStatus?.branchName
      );
    },
    execute: () => {
      const remote = getSelectedRemote();
      if (remote)
        openBlade("ext:github:create-pr", {
          owner: remote.owner,
          repo: remote.repo,
        });
    },
  });

  // Restore session from keychain on startup
  useGitHubStore.getState().checkAuth();

  // Subscribe to repo changes for remote auto-detection
  let prevRepoPath: string | null =
    useRepositoryStore.getState().repoStatus?.repoPath ?? null;
  unsubRepoWatch = useRepositoryStore.subscribe((state) => {
    const currentPath = state.repoStatus?.repoPath ?? null;
    if (currentPath !== prevRepoPath) {
      prevRepoPath = currentPath;
      // Clear cached GitHub data from previous repo
      queryClient.removeQueries({ queryKey: ["ext:github"] });
      // The previous repository's remotes and selection are void from here
      useGitHubStore.getState().resetRemotes();
      if (currentPath) useGitHubStore.getState().detectRemotes();
    }
  });

  // Every answer used up some of the quota: keep the figures shown (and the
  // low-quota warning) in step. Asking for them is free.
  const unsubQuota = queryClient.getQueryCache().subscribe((event) => {
    if (
      event.type === "updated" &&
      event.action.type === "success" &&
      event.query.queryKey[0] === "ext:github"
    )
      useGitHubStore.getState().checkRateLimit();
  });
  api.onDispose(unsubQuota);

  // A remote may have been added in a terminal while the app was open
  const onFocus = () => {
    if (useRepositoryStore.getState().repoStatus)
      useGitHubStore.getState().detectRemotes();
  };
  window.addEventListener("focus", onFocus);
  api.onDispose(() => window.removeEventListener("focus", onFocus));

  // Refresh toolbar visibility when auth or remotes change
  unsubGitHubWatch = useGitHubStore.subscribe((state, prevState) => {
    if (
      state.isAuthenticated !== prevState.isAuthenticated ||
      state.detectedRemotes !== prevState.detectedRemotes
    ) {
      useToolbarRegistry.getState().refreshVisibility();
    }
  });

  // Also detect remotes if a repo is already open
  if (useRepositoryStore.getState().repoStatus) {
    useGitHubStore.getState().detectRemotes();
  }
}

export function onDeactivate(): void {
  // Cancel any active polling
  cancelGitHubPolling();

  // Clean up ALL cached GitHub API data
  queryClient.removeQueries({ queryKey: ["ext:github"] });

  // Unsubscribe from store watchers
  if (unsubRepoWatch) {
    unsubRepoWatch();
    unsubRepoWatch = null;
  }
  if (unsubGitHubWatch) {
    unsubGitHubWatch();
    unsubGitHubWatch = null;
  }

  // Reset transient state but NOT auth state
  const state = useGitHubStore.getState();
  if (state.isAuthenticating) {
    state.cancelAuth();
  }
}

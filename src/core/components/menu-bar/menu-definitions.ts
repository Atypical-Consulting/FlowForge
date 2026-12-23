import type { LucideIcon } from "lucide-react";
import {
  BarChart3,
  CircleDot,
  FileText,
  FolderOpen,
  FolderPlus,
  FolderTree,
  GitFork,
  GitPullRequest,
  GitPullRequestCreate,
  Maximize2,
  PanelLeft,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Settings,
  Sun,
  X,
} from "lucide-react";

export interface MenuItemDef {
  type: "action";
  id: string;
  label: string;
  icon?: LucideIcon;
  /**
   * Command this entry executes. Its registered shortcut is the hint shown
   * next to the label -- menus never hard-code shortcut strings.
   */
  commandId: string;
}

export interface MenuDividerDef {
  type: "divider";
  id: string;
}

export type MenuEntryDef = MenuItemDef | MenuDividerDef;

export interface MenuDef {
  id: string;
  label: string;
  items: MenuEntryDef[];
}

/**
 * Few entries, and none that another visible control already offers: the header
 * has Changes, History, the branches, the sync buttons and the palette; the
 * sidebar has New Branch; the staging panel has its Stage buttons. The palette
 * has everything. Entries whose command does not apply are not shown.
 */
export const menuDefinitions: MenuDef[] = [
  {
    id: "file",
    label: "File",
    items: [
      {
        type: "action",
        id: "file-new-repo",
        label: "New Repository...",
        icon: FolderPlus,
        commandId: "ext:init-repo:init-repository",
      },
      {
        type: "action",
        id: "file-open-repo",
        label: "Open Repository...",
        icon: FolderOpen,
        commandId: "ext:repository:open-repository",
      },
      {
        type: "action",
        id: "file-clone-repo",
        label: "Clone Repository...",
        icon: GitFork,
        commandId: "ext:repository:clone-repository",
      },
      { type: "divider", id: "file-div-1" },
      {
        type: "action",
        id: "file-extensions",
        label: "Extensions",
        icon: Puzzle,
        commandId: "open-extension-manager",
      },
      {
        type: "action",
        id: "file-settings",
        label: "Settings",
        icon: Settings,
        commandId: "open-settings",
      },
      { type: "divider", id: "file-div-2" },
      {
        type: "action",
        id: "file-close-repo",
        label: "Close Repository",
        icon: X,
        commandId: "ext:repository:close-repository",
      },
    ],
  },
  {
    id: "view",
    label: "View",
    items: [
      {
        type: "action",
        id: "view-toggle-sidebar",
        label: "Toggle Sidebar",
        icon: PanelLeft,
        commandId: "toggle-sidebar",
      },
      {
        type: "action",
        id: "view-expand",
        label: "Expand or Restore Blade",
        icon: Maximize2,
        commandId: "toggle-focus-mode",
      },
      {
        type: "action",
        id: "view-reset-layout",
        label: "Reset Layout",
        icon: RotateCcw,
        commandId: "reset-layout",
      },
      { type: "divider", id: "view-div-1" },
      {
        type: "action",
        id: "view-theme",
        label: "Toggle Theme",
        icon: Sun,
        commandId: "toggle-theme",
      },
    ],
  },
  {
    id: "repository",
    label: "Repository",
    items: [
      {
        type: "action",
        id: "repo-browse",
        label: "Browse Files",
        icon: FolderTree,
        commandId: "ext:repository:browse-files",
      },
      {
        type: "action",
        id: "repo-insights",
        label: "Insights",
        icon: BarChart3,
        commandId: "ext:git-insights:show-insights",
      },
      {
        type: "action",
        id: "repo-changelog",
        label: "Generate Changelog",
        icon: FileText,
        commandId: "ext:conventional-commits:generate-changelog",
      },
      { type: "divider", id: "repo-div-1" },
      {
        type: "action",
        id: "repo-prs",
        label: "Pull Requests",
        icon: GitPullRequest,
        commandId: "ext:github:open-pull-requests",
      },
      {
        type: "action",
        id: "repo-issues",
        label: "Issues",
        icon: CircleDot,
        commandId: "ext:github:open-issues",
      },
      {
        type: "action",
        id: "repo-create-pr",
        label: "Create Pull Request",
        icon: GitPullRequestCreate,
        commandId: "ext:github:create-pull-request",
      },
      { type: "divider", id: "repo-div-2" },
      {
        type: "action",
        id: "repo-refresh",
        label: "Refresh All",
        icon: RefreshCw,
        commandId: "ext:repository:refresh-all",
      },
      {
        type: "action",
        id: "repo-reveal",
        label: "Reveal in File Manager",
        icon: FolderOpen,
        commandId: "ext:repository:reveal",
      },
    ],
  },
];

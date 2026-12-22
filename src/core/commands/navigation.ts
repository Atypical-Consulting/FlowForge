import { FileText, History, PenLine, Search } from "lucide-react";
import { registerCommand } from "@/framework/command-palette/commandRegistry";
import { usePaletteStore as useCommandPaletteStore } from "@/framework/command-palette/paletteStore";
import { getNavigationActor } from "@/framework/layout/navigation/context";
import { showTopologyView } from "../lib/topologyNavigation";
import { useGitOpsStore as useRepositoryStore } from "../stores/domain/git-ops";

registerCommand({
  id: "command-palette",
  title: "Command Palette",
  description: "Open the command palette",
  category: "Navigation",
  shortcut: "mod+k",
  icon: Search,
  action: () => {
    useCommandPaletteStore.getState().togglePalette();
  },
});

registerCommand({
  id: "show-changes",
  title: "Show Changes",
  description: "See, stage and compare the uncommitted changes",
  category: "Navigation",
  shortcut: "mod+1",
  icon: FileText,
  action: () => {
    getNavigationActor().send({ type: "SWITCH_WORKFLOW", workflow: "staging" });
  },
  enabled: () => !!useRepositoryStore.getState().repoStatus,
});

registerCommand({
  id: "write-commit-message",
  title: "Write Commit Message",
  description: "Go to the message of the next commit, in Changes",
  category: "Navigation",
  icon: PenLine,
  action: () => {
    document.dispatchEvent(new CustomEvent("focus-commit-message"));
  },
  enabled: () => !!useRepositoryStore.getState().repoStatus,
});

registerCommand({
  id: "show-history",
  title: "Show History",
  description: "Show the commits as a list",
  category: "Navigation",
  shortcut: "mod+2",
  icon: History,
  action: () => {
    showTopologyView("history");
  },
  enabled: () => !!useRepositoryStore.getState().repoStatus,
});

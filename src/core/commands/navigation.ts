import { FileText, History, Search } from "lucide-react";
import { registerCommand } from "@/framework/command-palette/commandRegistry";
import { usePaletteStore as useCommandPaletteStore } from "@/framework/command-palette/paletteStore";
import { getNavigationActor } from "@/framework/layout/navigation/context";
import { showHistory } from "../lib/historyNavigation";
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
  id: "show-history",
  title: "Show History",
  description: "Show the commits and their branches",
  category: "Navigation",
  shortcut: "mod+2",
  icon: History,
  action: () => {
    showHistory();
  },
  enabled: () => !!useRepositoryStore.getState().repoStatus,
});

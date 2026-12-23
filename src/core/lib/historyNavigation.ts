import { getNavigationActor } from "@/framework/layout/navigation/context";

/**
 * Show the history. Shared by the "Show History" and "Show Commit Graph"
 * commands, the mod+2 hotkey and the default-view setting.
 */
export function showHistory(): void {
  getNavigationActor().send({ type: "SWITCH_WORKFLOW", workflow: "topology" });
}

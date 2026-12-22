import { commands } from "../../bindings";
import { usePreferencesStore } from "../stores/domain/preferences";

/**
 * The remote that push, pull and fetch talk to: the "Default remote" setting
 * when the repository has it, then `origin`, then the first one configured.
 */
export async function getSyncRemote(): Promise<string> {
  const preferred =
    usePreferencesStore.getState().settingsData.git.defaultRemote.trim() ||
    "origin";
  const remotes = await commands.getRemotes();
  if (remotes.status === "error") return preferred;
  const names = remotes.data.map((r) => r.name);
  return (
    [preferred, "origin"].find((name) => names.includes(name)) ??
    names[0] ??
    preferred
  );
}

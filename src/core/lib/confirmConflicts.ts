import { openBlade } from "@/framework/layout/bladeOpener";
import { confirm } from "@/framework/stores/confirm";
import { toast } from "@/framework/stores/toast";
import { commands } from "../../bindings";
import { hasConflictMarkers } from "../../extensions/conflict-resolution/lib/conflictParser";
import { orThrow } from "./orThrow";

/** Whether nothing in the file shows that its conflict was settled. */
async function isUnsettled(path: string): Promise<boolean> {
  const sides = await commands.getConflictContent(path);
  const diff = await commands.getFileDiff(path, false, 0);
  // Cannot tell: ask.
  if (sides.status === "error" || diff.status === "error") return true;
  const { ours, theirs } = sides.data;
  const file = diff.data;
  if (file.isBinary || hasConflictMarkers(file.newContent)) return true;
  // One side deleted it, and git left the version of the other.
  return (
    (ours === null || theirs === null) && file.newContent === (ours ?? theirs)
  );
}

/**
 * Staging a conflicted file marks it as resolved, as it is. Ask first when it
 * does not look resolved; without `paths`, about every file in conflict.
 * Resolves to whether to go on.
 */
export async function confirmConflicts(paths?: string[]): Promise<boolean> {
  const conflicts = await orThrow(commands.listConflictFiles());
  const unsettled: string[] = [];
  for (const path of conflicts) {
    if (paths && !paths.includes(path)) continue;
    if (await isUnsettled(path)) unsettled.push(path);
  }
  if (unsettled.length === 0) return true;

  const [first, ...others] = unsettled;
  const what =
    others.length === 0 ? first : `${first} and ${others.length} more`;
  const confirmed = await confirm({
    title: "Conflicts are not resolved",
    description: `Staging marks them as resolved with the content they have now, conflict markers included:\n${unsettled.slice(0, 10).join("\n")}${unsettled.length > 10 ? `\nand ${unsettled.length - 10} more` : ""}`,
    confirmLabel: "Stage anyway",
    danger: true,
  });
  if (!confirmed) {
    toast.info(`Still in conflict: ${what}`, {
      label: "Open resolver",
      onClick: () => openBlade("conflict-resolution", { filePath: first }),
    });
  }
  return confirmed;
}

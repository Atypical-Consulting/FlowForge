import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/framework/stores/toast";
import { commands, type FileChange } from "../../../../bindings";
import { confirmConflicts } from "../../../lib/confirmConflicts";
import { orThrow } from "../../../lib/orThrow";
import { INDEX_SCOPE } from "../../../lib/queryClient";
import { useGitOpsStore } from "../../../stores/domain/git-ops";
import { pinRepository } from "../../../stores/domain/git-ops/trackRepository";
import { isConflicted } from "../utils/listedFiles";
import { getSectionPaths } from "../utils/sectionPaths";

interface StagingAction {
  verb: string;
  pinned: () => void;
  run: () => Promise<null>;
  /** Of the files in conflict that this would mark as resolved */
  conflicts?: string[];
}

/** Stage/unstage files: failures are reported and stale queries refreshed. */
export function useStagingActions() {
  const queryClient = useQueryClient();

  const { mutate } = useMutation({
    scope: INDEX_SCOPE,
    mutationFn: async ({ pinned, run, conflicts = [] }: StagingAction) => {
      pinned();
      if (conflicts.length > 0) {
        if (!(await confirmConflicts(conflicts))) return null;
        pinned();
      }
      return run();
    },
    onError: (error, { verb }) =>
      toast.error(`Could not ${verb}: ${error.message}`),
    onSettled: () => {
      for (const key of ["stagingStatus", "fileDiff", "fileDiffHunks"])
        queryClient.invalidateQueries({ queryKey: [key] });
    },
  });

  return {
    stageFiles: (files: FileChange[]) => {
      const paths = getSectionPaths(files);
      if (paths.length === 0) return;
      mutate({
        verb: "stage",
        pinned: pinRepository(useGitOpsStore.getState),
        run: () => orThrow(commands.stageFiles(paths)),
        conflicts: files.filter(isConflicted).map((f) => f.path),
      });
    },
    unstageFiles: (files: FileChange[]) => {
      const paths = getSectionPaths(files);
      if (paths.length === 0) return;
      mutate({
        verb: "unstage",
        pinned: pinRepository(useGitOpsStore.getState),
        run: () => orThrow(commands.unstageFiles(paths)),
      });
    },
  };
}

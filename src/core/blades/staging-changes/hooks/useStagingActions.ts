import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/framework/stores/toast";
import { commands, type FileChange } from "../../../../bindings";
import { orThrow } from "../../../lib/orThrow";
import { getSectionPaths } from "../utils/sectionPaths";

/** Stage/unstage files: failures are reported and stale queries refreshed. */
export function useStagingActions() {
  const queryClient = useQueryClient();

  const { mutate } = useMutation({
    mutationFn: ({ run }: { verb: string; run: () => Promise<null> }) => run(),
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
      mutate({ verb: "stage", run: () => orThrow(commands.stageFiles(paths)) });
    },
    unstageFiles: (files: FileChange[]) => {
      const paths = getSectionPaths(files);
      if (paths.length === 0) return;
      mutate({
        verb: "unstage",
        run: () => orThrow(commands.unstageFiles(paths)),
      });
    },
  };
}

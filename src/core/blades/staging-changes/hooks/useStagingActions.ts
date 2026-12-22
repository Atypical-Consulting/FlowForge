import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/framework/stores/toast";
import { commands } from "../../../../bindings";
import { orThrow } from "../../../lib/orThrow";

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
    stageFile: (path: string) =>
      mutate({ verb: "stage", run: () => orThrow(commands.stageFile(path)) }),
    unstageFile: (path: string) =>
      mutate({
        verb: "unstage",
        run: () => orThrow(commands.unstageFile(path)),
      }),
    stageFiles: (paths: string[]) =>
      mutate({ verb: "stage", run: () => orThrow(commands.stageFiles(paths)) }),
    unstageFiles: (paths: string[]) =>
      mutate({
        verb: "unstage",
        run: () => orThrow(commands.unstageFiles(paths)),
      }),
  };
}

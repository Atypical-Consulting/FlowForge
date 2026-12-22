import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { gitHookBus } from "@/core/services/gitHookBus";
import { toast } from "@/framework/stores/toast";
import { commands, type GitError } from "../../bindings";
import { getErrorMessage } from "../lib/errors";
import { INDEX_SCOPE } from "../lib/queryClient";
import { runSync } from "../lib/syncRemote";
import { useGitOpsStore } from "../stores/domain/git-ops";
import { trackRepository } from "../stores/domain/git-ops/trackRepository";

function commitErrorMessage(error: GitError): string {
  // The backend only sends the paths for this one.
  return error.type === "UnresolvedConflicts"
    ? `Resolve the conflicts in ${error.message} first`
    : getErrorMessage(error);
}

interface UseCommitExecutionOptions {
  onCommitSuccess?: (message: string) => void;
}

/**
 * Reusable hook for commit and push mutations.
 *
 * Extracted from CommitForm.tsx to be shared between sidebar and blade.
 */
export function useCommitExecution(options?: UseCommitExecutionOptions) {
  const queryClient = useQueryClient();

  const [isPushing, setIsPushing] = useState(false);

  const push = async () => {
    setIsPushing(true);
    await runSync("push");
    setIsPushing(false);
  };

  const commitMutation = useMutation({
    scope: INDEX_SCOPE,
    mutationFn: async ({
      message,
      amend,
      isSameRepository,
    }: {
      message: string;
      amend: boolean;
      isSameRepository: () => boolean;
    }) => {
      // It may have waited behind a slow "stage".
      if (!isSameRepository())
        throw new Error("another repository was opened meanwhile");
      // The binding resolves with an error status instead of rejecting.
      const result = await commands.createCommit(message, amend);
      if (result.status === "error") {
        throw new Error(commitErrorMessage(result.error));
      }
      return result.data;
    },
    onSuccess: (_data, { message: commitMessage, isSameRepository }) => {
      queryClient.invalidateQueries({ queryKey: ["stagingStatus"] });
      queryClient.invalidateQueries({ queryKey: ["commitHistory"] });
      queryClient.invalidateQueries({ queryKey: ["repositoryStatus"] });
      gitHookBus.emitDid("commit", { commitMessage });

      const shortMessage =
        commitMessage.length > 50
          ? `${commitMessage.slice(0, 50)}...`
          : commitMessage;
      toast.success(
        `Committed: ${shortMessage}`,
        isSameRepository()
          ? { label: "Push now", onClick: () => void push() }
          : undefined,
      );
      options?.onCommitSuccess?.(commitMessage);
    },
    onError: (error) => {
      toast.error(`Commit failed: ${error.message}`);
    },
  });

  // `isPending` only turns true after the hook round-trip and a re-render, so a
  // double click would otherwise create two commits.
  const inFlight = useRef(false);

  /** Resolves with whether the commit was created; failures are toasted. */
  const commit = async (message: string, amend = false): Promise<boolean> => {
    if (inFlight.current) return false;
    inFlight.current = true;
    const isSameRepository = trackRepository(useGitOpsStore.getState);
    try {
      const willResult = await gitHookBus.emitWill("commit", {
        commitMessage: message,
      });
      if (willResult.cancel) {
        toast.warning(willResult.reason ?? "Commit cancelled by extension");
        return false;
      }
      await commitMutation.mutateAsync({ message, amend, isSameRepository });
      return true;
    } catch {
      return false; // surfaced by the onError toast
    } finally {
      inFlight.current = false;
    }
  };

  const commitAndPush = async (message: string, amend = false) => {
    const isSameRepository = trackRepository(useGitOpsStore.getState);
    if ((await commit(message, amend)) && isSameRepository()) await push();
  };

  return {
    commit,
    commitAndPush,
    push,
    isCommitting: commitMutation.isPending,
    isPushing,
    isBusy: commitMutation.isPending || isPushing,
    commitError: commitMutation.error,
  };
}

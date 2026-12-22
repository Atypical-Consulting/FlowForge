import { useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { confirm } from "@/framework/stores/confirm";
import { toast } from "@/framework/stores/toast";
import { commands } from "../../../bindings";
import { getErrorMessage } from "../../../core/lib/errors";
import { useGitOpsStore } from "../../../core/stores/domain/git-ops";
import {
  type ConventionalMessageParts,
  parseConventionalMessage,
} from "../lib/conventional-utils";

interface UseAmendPrefillOptions {
  mode: "simple" | "conventional";
}

/**
 * Reusable hook for amend mode with last commit pre-fill.
 *
 * Extracted from CommitForm.tsx to be shared between sidebar and blade.
 */
export function useAmendPrefill({ mode: _mode }: UseAmendPrefillOptions) {
  const [amend, setAmend] = useState(false);

  const { data: lastMessageResult, refetch: refetchLastMessage } = useQuery({
    queryKey: ["lastCommitMessage"],
    queryFn: () => commands.getLastCommitMessage(),
    enabled: false,
  });

  const lastMessage =
    lastMessageResult?.status === "ok" ? lastMessageResult.data : null;

  const originalMessage = lastMessage?.fullMessage ?? null;

  /** The last commit message; null, and a toast saying why, on failure. */
  const readLastMessage = useCallback(async () => {
    const { data, error } = await refetchLastMessage();
    if (!error && data?.status === "ok") return data.data;
    const reason =
      data?.status === "error" ? getErrorMessage(data.error) : String(error);
    toast.error(`Cannot amend the last commit: ${reason}`);
    return null;
  }, [refetchLastMessage]);

  const toggleAmend = useCallback(
    async (
      checked: boolean,
      callbacks: {
        onPrefill?: (fullMessage: string) => void;
        onClear?: () => void;
        hasContent?: boolean;
      },
    ) => {
      if (checked) {
        const fetchedMessage = await readLastMessage();
        if (fetchedMessage) {
          if (!callbacks.hasContent) {
            callbacks.onPrefill?.(fetchedMessage.fullMessage);
            setAmend(true);
          } else {
            const shouldReplace = await confirm({
              title: "Replace commit message",
              description:
                "You have unsaved text. Replace with previous commit message?",
              confirmLabel: "Replace",
              cancelLabel: "Keep my text",
            });
            if (shouldReplace) {
              callbacks.onPrefill?.(fetchedMessage.fullMessage);
            }
            setAmend(true);
          }
        }
      } else {
        setAmend(false);
        callbacks.onClear?.();
      }
    },
    [readLastMessage],
  );

  /**
   * The last commit message as conventional commit fields; null when it could
   * not be read.
   */
  const loadLastCommitParts =
    useCallback(async (): Promise<ConventionalMessageParts | null> => {
      const lastMessage = await readLastMessage();
      if (!lastMessage) return null;
      const { fullMessage } = lastMessage;
      const parsed = parseConventionalMessage(fullMessage);
      if (parsed) return parsed;
      // Non-CC commit: subject as description, the rest as body
      const [subject, ...rest] = fullMessage.split("\n");
      return {
        commitType: "",
        scope: "",
        description: subject,
        body: rest.join("\n").trim(),
        isBreaking: false,
        breakingDescription: "",
      };
    }, [readLastMessage]);

  return {
    amend,
    setAmend,
    toggleAmend,
    loadLastCommitParts,
    lastMessage,
    originalMessage,
    refetchLastMessage,
  };
}

/**
 * Changes once HEAD moved, by a checkout here or a commit in a terminal: "the
 * last commit" is then not the one that was loaded.
 */
export function useHeadKey(): string | null {
  return useGitOpsStore(
    ({ repoStatus, branchList }) =>
      repoStatus &&
      `${repoStatus.repoPath}\n${repoStatus.branchName}\n${branchList.find((b) => b.isHead)?.lastCommitOid}`,
  );
}

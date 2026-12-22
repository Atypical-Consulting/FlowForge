import { useQuery } from "@tanstack/react-query";
import {
  Cherry,
  GitMerge,
  Loader2,
  Maximize2,
  RotateCcw,
  Undo2,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useCommandShortcut } from "@/framework/command-palette/useCommandShortcut";
import { getNavigationActor } from "@/framework/layout/navigation/context";
import { confirm } from "@/framework/stores/confirm";
import { commands, type RepoStatus } from "../../../bindings";
import { useExtensionHost } from "../../../extensions";
import { ConventionalCommitForm } from "../../../extensions/conventional-commits/components/ConventionalCommitForm";
import {
  useAmendPrefill,
  useHeadKey,
} from "../../../extensions/conventional-commits/hooks/useAmendPrefill";
import { useBladeNavigation } from "../../hooks/useBladeNavigation";
import { useCommitExecution } from "../../hooks/useCommitExecution";
import { getErrorMessage } from "../../lib/errors";
import { cn } from "../../lib/utils";
import { useGitOpsStore } from "../../stores/domain/git-ops";
import { useUIStore } from "../../stores/domain/ui-state";
import { Button } from "../ui/button";
import { ShortcutTooltip } from "../ui/ShortcutTooltip";

/**
 * Merge / cherry-pick / revert state fields of `RepoStatus` returned by
 * `get_repository_status`.
 *
 * Declared locally (and intersected with the generated type) so this file
 * compiles whether or not `src/bindings.ts` has been regenerated with them;
 * once it has, this can be dropped in favour of `RepoStatus` alone.
 */
interface MergeStateFields {
  mergeInProgress?: boolean;
  mergeHeadBranch?: string | null;
  /** `.git/MERGE_MSG`: the message git prepared for the pending commit. */
  mergeMessage?: string | null;
  cherryPickInProgress?: boolean;
  revertInProgress?: boolean;
  /** Short oid of the commit being cherry-picked or reverted. */
  sequencerHead?: string | null;
}

/** Drop `#` comment lines (as `git commit` does) and surrounding blank lines. */
export function stripCommentLines(text: string): string {
  return text
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n")
    .trim();
}

/** Unfinished messages by repository, for when the user comes back to one. */
export const drafts = new Map<string, string>();

/** Bring the form on screen, in the Changes view. */
function showCommitForm(slot: HTMLElement | null | undefined) {
  useUIStore.getState().setStagingDiffExpanded(false);
  // Hidden when a blade opened from Changes leaves no room for the list.
  if (slot && slot.offsetParent !== null) return;
  getNavigationActor().send({ type: "SWITCH_WORKFLOW", workflow: "staging" });
}

interface CommitFormProps {
  /** Where to show the form; null while the Changes view is not on screen. */
  slot?: HTMLElement | null;
}

export function CommitForm({ slot }: CommitFormProps) {
  const [useConventional, setUseConventional] = useState(false);
  const repoPath = useGitOpsStore((s) => s.repoStatus?.repoPath ?? "");
  const [message, setMessage] = useState(() => drafts.get(repoPath) ?? "");
  const { bladeStack, openBlade } = useBladeNavigation();
  const repoStatus = useGitOpsStore((s) => s.repoStatus) as
    | (RepoStatus & MergeStateFields)
    | null;
  const mergeInProgress = repoStatus?.mergeInProgress ?? false;
  const mergeHeadBranch = repoStatus?.mergeHeadBranch ?? null;
  const mergeMessage = repoStatus?.mergeMessage ?? null;
  const cherryPickInProgress = repoStatus?.cherryPickInProgress ?? false;
  const revertInProgress = repoStatus?.revertInProgress ?? false;
  const sequencerHead = repoStatus?.sequencerHead ?? null;
  // Any operation whose prepared message (MERGE_MSG) should prefill the form.
  const operationInProgress =
    mergeInProgress || cherryPickInProgress || revertInProgress;
  const isCCActive = useExtensionHost(
    (s) => s.extensions.get("conventional-commits")?.status === "active",
  );
  const isCCBladeOpen = bladeStack.some(
    (b) => b.type === "conventional-commit",
  );

  const { commit, isCommitting, commitError } = useCommitExecution({
    onCommitSuccess: (committed) => {
      // Keep whatever was typed while the commit was running.
      setMessage((current) => (current === committed ? "" : current));
      amendPrefill.setAmend(false);
      // The button is disabled again: write the next message.
      const focused = document.activeElement;
      if (focused === document.body || formRef.current?.contains(focused)) {
        focusRequested.current = true;
        takeFocus();
      }
    },
  });

  const amendPrefill = useAmendPrefill({ mode: "simple" });
  const amendShortcut = useCommandShortcut("ext:sync:toggle-amend");
  // Amending the pre-merge HEAD during a merge would silently drop the merge
  // (the backend refuses it too), so amend is forced off while merging.
  const amend = amendPrefill.amend && !mergeInProgress;

  // Unticking amend must give back the draft it replaced, and never erase text
  // the user wrote or edited themselves.
  const replacedDraft = useRef({ draft: "", prefilled: "" });
  const toggleAmend = (checked: boolean) =>
    amendPrefill.toggleAmend(checked, {
      onPrefill: (msg) => {
        replacedDraft.current = { draft: message, prefilled: msg };
        setMessage(msg);
      },
      onClear: () => {
        const { draft, prefilled } = replacedDraft.current;
        if (message === prefilled) setMessage(draft);
      },
      hasContent: message.trim().length > 0,
    });

  const headKey = useHeadKey();
  // biome-ignore lint/correctness/useExhaustiveDependencies: headKey is the trigger
  useEffect(() => {
    if (amendPrefill.amend) toggleAmend(false);
  }, [headKey]);

  // The message area grows with its text, up to its maximum height.
  const messageRef = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: message is the trigger; the area is new with the slot or the mode
  useLayoutEffect(() => {
    const area = messageRef.current;
    if (!area) return;
    area.style.height = "auto";
    area.style.height = `${area.scrollHeight + area.offsetHeight - area.clientHeight}px`;
  }, [message, slot, useConventional]);

  const formRef = useRef<HTMLDivElement>(null);
  const focusRequested = useRef(false);
  const focusMessage = () => {
    focusRequested.current = true;
    showCommitForm(slot);
    // After the palette has given the focus back.
    setTimeout(takeFocus, 50);
  };
  const takeFocus = () => {
    const field = formRef.current?.querySelector<HTMLElement>(
      "[data-commit-message]",
    );
    if (!field || !focusRequested.current) return;
    focusRequested.current = false;
    field.focus();
  };
  // Changes was not on screen: the form has just been given its place.
  // biome-ignore lint/correctness/useExhaustiveDependencies: slot is the trigger
  useEffect(takeFocus, [slot]);

  // Asked for by a shortcut or the command palette
  useEffect(() => {
    const handleToggleAmend = () => {
      focusMessage();
      if (mergeInProgress) return;
      toggleAmend(!amendPrefill.amend);
    };
    document.addEventListener("toggle-amend", handleToggleAmend);
    document.addEventListener("focus-commit-message", focusMessage);
    return () => {
      document.removeEventListener("toggle-amend", handleToggleAmend);
      document.removeEventListener("focus-commit-message", focusMessage);
    };
  });

  // Auto-reset conventional commit mode when extension is disabled
  useEffect(() => {
    if (!isCCActive && useConventional) {
      setUseConventional(false);
    }
  }, [isCCActive, useConventional]);

  // Pre-fill the message git prepared in MERGE_MSG once per merge (or
  // cherry-pick / revert), and only into an empty field so a message the user
  // is typing is never replaced.
  const prefilledMergeMessage = useRef<string | null>(null);
  useEffect(() => {
    if (!operationInProgress) {
      // Finished or aborted: git's message must not label the next commit.
      const prepared = prefilledMergeMessage.current;
      if (prepared !== null && message === stripCommentLines(prepared)) {
        setMessage("");
      }
      prefilledMergeMessage.current = null;
      return;
    }
    if (
      mergeMessage &&
      prefilledMergeMessage.current !== mergeMessage &&
      message.trim().length === 0
    ) {
      prefilledMergeMessage.current = mergeMessage;
      // MERGE_MSG carries git's "# Conflicts:" comment block; git strips
      // comment lines on commit, we must do the same before prefilling.
      setMessage(stripCommentLines(mergeMessage));
    }
  }, [operationInProgress, mergeMessage, message]);

  // Only the user's own words: not a message prepared by git or by amend.
  const isPrepared =
    prefilledMergeMessage.current !== null &&
    message === stripCommentLines(prefilledMergeMessage.current);
  const draft =
    amendPrefill.amend && message === replacedDraft.current.prefilled
      ? replacedDraft.current.draft
      : message;
  useEffect(() => {
    drafts.set(repoPath, isPrepared ? "" : draft);
  }, [repoPath, isPrepared, draft]);

  const { data: result, error: statusError } = useQuery({
    queryKey: ["stagingStatus"],
    queryFn: () => commands.getStagingStatus(),
  });

  const status = result?.status === "ok" ? result.data : null;
  const statusFailure =
    result?.status === "error"
      ? getErrorMessage(result.error)
      : statusError?.message;
  const hasStagedFiles = status && status.staged.length > 0;
  // A merge commit is valid even when the resolved tree matches HEAD.
  const hasCommittableChanges = hasStagedFiles || mergeInProgress;

  // Handle commit from ConventionalCommitForm
  const handleConventionalCommit = (commitMessage: string) =>
    commit(commitMessage, false);

  // Simple form logic
  const canSimpleCommit =
    (hasCommittableChanges || amend) && message.trim().length > 0;
  const lines = message.split("\n");
  const subject = lines[0] || "";
  const subjectLength = subject.length;

  const subjectStatus =
    subjectLength === 0
      ? "empty"
      : subjectLength <= 50
        ? "good"
        : subjectLength <= 72
          ? "warning"
          : "error";

  const nothingStaged = statusFailure ? (
    <p role="alert" className="text-xs text-ctp-red text-center">
      Could not read the staged changes: {statusFailure}
    </p>
  ) : (
    <p className="text-xs text-ctp-overlay0 text-center">
      No staged changes to commit
    </p>
  );

  const form = (
    <div
      ref={formRef}
      className="border-t border-ctp-surface0 p-3 bg-ctp-crust"
    >
      {/* Mode toggle */}
      <div className="flex items-center justify-between gap-2 mb-3">
        <span className="text-sm font-medium text-ctp-subtext1">Commit</span>
        {isCCActive && (
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2 text-xs text-ctp-overlay1 cursor-pointer">
              <input
                type="checkbox"
                checked={useConventional}
                onChange={(e) => setUseConventional(e.target.checked)}
                className="rounded border-ctp-surface2 bg-ctp-surface0 text-ctp-blue focus:ring-ctp-blue"
              />
              Conventional Commits
            </label>
            {useConventional && !isCCBladeOpen && (
              <button
                type="button"
                onClick={() =>
                  openBlade("conventional-commit", {}, "Conventional Commit")
                }
                className="p-1 text-ctp-overlay1 hover:text-ctp-blue rounded"
                title="Open in full-width blade"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </div>

      {mergeInProgress ? (
        <p
          role="status"
          className="flex items-center gap-1.5 mb-2 text-xs text-ctp-peach"
        >
          <GitMerge className="w-3.5 h-3.5 shrink-0" />
          <span>
            Merging {mergeHeadBranch ? <b>{mergeHeadBranch}</b> : "MERGE_HEAD"}{" "}
            &mdash; this commit will complete the merge
          </span>
        </p>
      ) : cherryPickInProgress ? (
        <p
          role="status"
          className="flex items-center gap-1.5 mb-2 text-xs text-ctp-peach"
        >
          <Cherry className="w-3.5 h-3.5 shrink-0" />
          <span>
            Cherry-picking{" "}
            {sequencerHead ? <b>{sequencerHead}</b> : "CHERRY_PICK_HEAD"}{" "}
            &mdash; this commit will complete it
          </span>
        </p>
      ) : revertInProgress ? (
        <p
          role="status"
          className="flex items-center gap-1.5 mb-2 text-xs text-ctp-peach"
        >
          <Undo2 className="w-3.5 h-3.5 shrink-0" />
          <span>
            Reverting {sequencerHead ? <b>{sequencerHead}</b> : "REVERT_HEAD"}{" "}
            &mdash; this commit will complete it
          </span>
        </p>
      ) : null}

      {/* Conventional commit mode */}
      {useConventional && isCCBladeOpen ? (
        /* Placeholder when blade is open */
        <div className="flex flex-col items-center gap-2 py-6 text-ctp-overlay1">
          <span className="text-sm">Editing in blade view</span>
        </div>
      ) : useConventional ? (
        <div className="space-y-3">
          <ConventionalCommitForm
            onCommit={handleConventionalCommit}
            onCancel={() => setUseConventional(false)}
            disabled={isCommitting || !hasCommittableChanges}
          />
          {!hasCommittableChanges && nothingStaged}
          {commitError && (
            <p className="text-xs text-ctp-red text-center">
              {commitError.message}
            </p>
          )}
        </div>
      ) : (
        /* Simple commit form */
        <div className="space-y-2">
          <textarea
            ref={messageRef}
            data-commit-message
            dir="auto"
            aria-label="Commit message"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Commit message..."
            className={cn(
              "block w-full min-h-16 max-h-[min(15rem,20vh)] px-3 py-2 text-sm bg-ctp-mantle border border-ctp-surface1",
              "rounded resize-none focus:outline-none focus:border-ctp-blue",
              "text-ctp-text placeholder:text-ctp-overlay0",
            )}
          />

          {/* Character count and guidance */}
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <ShortcutTooltip
                shortcut={amendShortcut}
                label={
                  mergeInProgress
                    ? "Amend is unavailable during a merge"
                    : "Toggle Amend"
                }
                side="top"
              >
                <label
                  className={cn(
                    "flex items-center gap-1.5 text-ctp-overlay1",
                    mergeInProgress
                      ? "opacity-50 cursor-not-allowed"
                      : "cursor-pointer",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={amend}
                    disabled={mergeInProgress}
                    aria-label="Amend last commit"
                    onChange={(e) => toggleAmend(e.target.checked)}
                    className="rounded border-ctp-surface2"
                  />
                  <span className="text-xs">Amend last commit</span>
                </label>
              </ShortcutTooltip>
            </div>

            <span
              className={cn(
                "font-mono",
                subjectStatus === "good" && "text-ctp-green",
                subjectStatus === "warning" && "text-ctp-yellow",
                subjectStatus === "error" && "text-ctp-red",
                subjectStatus === "empty" && "text-ctp-overlay0",
              )}
            >
              {subjectLength}/50
              {subjectStatus === "warning" && " (suggested max)"}
              {subjectStatus === "error" && " (too long)"}
            </span>
          </div>

          {/* Commit button */}
          <Button
            onClick={async () => {
              if (amend) {
                const confirmed = await confirm({
                  title: "Amend commit",
                  description:
                    "Amend will rewrite the last commit. This cannot be undone. Continue?",
                  confirmLabel: "Amend",
                });
                if (!confirmed) return;
              }
              commit(message, amend);
            }}
            disabled={!canSimpleCommit || isCommitting}
            className="w-full"
          >
            {isCommitting ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Committing...
              </>
            ) : amend ? (
              <>
                <RotateCcw className="w-4 h-4 mr-2" />
                Amend Commit
              </>
            ) : (
              "Commit"
            )}
          </Button>

          {!hasCommittableChanges && !amend && nothingStaged}

          {commitError && (
            <p className="text-xs text-ctp-red text-center">
              {commitError.message}
            </p>
          )}
        </div>
      )}
    </div>
  );
  if (slot === undefined) return form;
  return slot && createPortal(form, slot);
}

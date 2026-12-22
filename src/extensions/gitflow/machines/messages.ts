import type { GitflowConfig, GitflowError } from "../../../bindings";
import { getErrorMessage } from "../../../core/lib/errors";
import type { GitflowContext } from "./types";

/** Tell the user what a refused gitflow operation means and what to do next. */
export function describeGitflowError(
  error: GitflowError,
  config?: GitflowConfig | null,
): string {
  const { mainBranch = "main", developBranch = "develop" } = config ?? {};

  switch (error.type) {
    case "MergeConflict":
      return `This branch conflicts with ${developBranch} or ${mainBranch}. Nothing was changed: merge the conflicting branch into this one, resolve the conflicts, then finish again.`;
    case "InvalidContext":
      return `Switch to ${error.data.expected} first (you are on ${error.data.actual}).`;
    case "ReleaseInProgress":
    case "HotfixInProgress":
      return `${error.data} is still in progress. Finish or abort it first.`;
    case "BranchNotFound":
      return `Branch '${error.data}' not found.`;
    case "BranchExists":
      return `A branch named '${error.data}' already exists.`;
    case "TagExists":
      return `A tag named '${error.data}' already exists. Nothing was changed: delete the tag, or rename this branch to a new version.`;
    case "InvalidBranchName":
      return `Not a valid name: ${error.data}`;
    case "NotOnFeatureBranch":
      return "You are not on a feature branch.";
    case "NotOnReleaseBranch":
      return "You are not on a release branch.";
    case "NotOnHotfixBranch":
      return "You are not on a hotfix branch.";
    case "UnbornHead":
      return "The repository has no commits yet.";
    case "Git":
      return error.data;
    default:
      return getErrorMessage(error);
  }
}

/**
 * Human-readable summary of a gitflow operation that just succeeded, in the
 * same voice as the sync toasts ("Pushed main to origin").
 *
 * `phase === null` means the operation was an abort.
 */
export function describeGitflowSuccess(
  context: Pick<GitflowContext, "operation" | "phase" | "name" | "result">,
  config?: GitflowConfig | null,
): string {
  const { mainBranch = "main", developBranch = "develop" } = config ?? {};
  const { operation, phase, name, result } = context;
  const label = operation ?? "gitflow operation";
  const subject = name ? `${label} ${name}` : label;

  if (phase === "start") {
    return result
      ? `Started ${subject} — now on ${result}`
      : `Started ${subject}`;
  }

  if (phase === "finish") {
    if (operation === "feature") {
      return `Finished ${subject} into ${developBranch}`;
    }
    const tagged = result ? `, tagged ${result}` : "";
    return `Finished ${subject} into ${mainBranch} and ${developBranch}${tagged}`;
  }

  return `Aborted ${subject}`;
}

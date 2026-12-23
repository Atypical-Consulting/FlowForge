import { GitPullRequestCreate } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useBlade } from "@/framework/layout/bladeContext";
import { commands } from "../../../bindings";
import { Button } from "../../../core/components/ui/button";
import { useBladeFormGuard } from "../../../core/hooks/useBladeFormGuard";
import { useBladeNavigation } from "../../../core/hooks/useBladeNavigation";
import { useGitOpsStore as useRepositoryStore } from "../../../core/stores/domain/git-ops";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { toGitHubError, useGitHubStore } from "../githubStore";
import { useCreatePullRequest } from "../hooks/useGitHubMutation";

interface CreatePullRequestBladeProps {
  owner: string;
  repo: string;
}

/**
 * Strip common branch prefixes and convert to a human-readable title.
 */
function branchToTitle(branch: string): string {
  const stripped = branch
    .replace(/^(feature|fix|hotfix|bugfix|release|chore)\//, "")
    .replace(/[-_]/g, " ");
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

export function CreatePullRequestBlade({
  owner,
  repo,
}: CreatePullRequestBladeProps) {
  const currentBranch = useRepositoryStore(
    (s) => s.repoStatus?.branchName ?? "",
  );

  const { openBlade, replaceBlade } = useBladeNavigation();
  const isAuthenticated = useGitHubStore((s) => s.isAuthenticated);
  const { markDirty, markClean } = useBladeFormGuard(
    useBlade()?.blade.id ?? "create-pr",
  );
  const [title, setTitle] = useState("");
  const [base, setBase] = useState("main");
  const [body, setBody] = useState("");
  const [isDraft, setIsDraft] = useState(false);
  const [isLoadingInfo, setIsLoadingInfo] = useState(true);
  const [isDetached, setIsDetached] = useState(false);
  const [infoError, setInfoError] = useState<string | null>(null);

  // Fields filled in by hand: a suggestion arriving later leaves them alone.
  const typedFields = useRef(new Set<string>());

  const mutation = useCreatePullRequest(owner, repo);

  // Auto-fill from branch info on mount
  useEffect(() => {
    let cancelled = false;
    const suggest = (field: string, apply: () => void) => {
      if (!typedFields.current.has(field)) apply();
    };

    async function loadBranchInfo() {
      try {
        const result = await commands.githubGetBranchInfoForPr();
        if (cancelled) return;
        if (result.status === "error") {
          throw toGitHubError(result.error);
        }
        setInfoError(null);
        setIsDetached(result.data.currentBranch === "HEAD");
        if (result.data.currentBranch === "HEAD") return;
        const { suggestedTitle, defaultBase, commitMessages } = result.data;
        suggest("pr-title", () => setTitle(suggestedTitle));
        suggest("pr-base", () => setBase(defaultBase));
        if (commitMessages.length > 0) {
          suggest("pr-body", () =>
            setBody(commitMessages.map((m) => `- ${m}`).join("\n")),
          );
        }
      } catch (error) {
        if (cancelled) return;
        setInfoError(error instanceof Error ? error.message : String(error));
        // Fallback to branch name parsing
        if (currentBranch)
          suggest("pr-title", () => setTitle(branchToTitle(currentBranch)));
      } finally {
        if (!cancelled) setIsLoadingInfo(false);
      }
    }

    loadBranchInfo();
    return () => {
      cancelled = true;
    };
  }, [currentBranch]);

  const isSameBranch = currentBranch === base.trim();
  const canSubmit =
    title.trim().length > 0 &&
    base.trim().length > 0 &&
    !isSameBranch &&
    !isDetached &&
    isAuthenticated &&
    !mutation.isPending;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    mutation.mutate(
      {
        title: title.trim(),
        head: currentBranch,
        base: base.trim(),
        body: body.trim() || undefined,
        draft: isDraft || undefined,
      },
      {
        onSuccess: (pr) => {
          markClean();
          replaceBlade({
            type: "ext:github:pull-request",
            title: `#${pr.number} ${pr.title}`,
            props: { owner, repo, number: pr.number },
          });
        },
      },
    );
  };

  return (
    <div className="h-full overflow-y-auto">
      <form
        onSubmit={handleSubmit}
        // What is typed is only kept here: ask before it is closed.
        onChange={(e) => {
          markDirty();
          typedFields.current.add((e.target as HTMLElement).id);
        }}
        className="px-4 py-4 space-y-4"
      >
        {/* Branch info bar */}
        <div className="flex items-center gap-2 text-xs text-ctp-overlay0">
          <GitPullRequestCreate className="w-4 h-4 text-ctp-green" />
          <span className="font-mono bg-ctp-surface0 px-1.5 py-0.5 rounded text-ctp-subtext1">
            {isDetached ? "no branch" : currentBranch || "..."}
          </span>
          <span>&rarr;</span>
          <input
            id="pr-base"
            type="text"
            aria-label="Base branch"
            value={base}
            onChange={(e) => setBase(e.target.value)}
            className="font-mono bg-ctp-mantle border border-ctp-surface1 rounded px-1.5 py-0.5 text-xs text-ctp-subtext1 w-24 focus:outline-none focus:border-ctp-blue"
            placeholder="main"
          />
        </div>

        {!isAuthenticated && (
          <div className="flex items-center gap-3 text-xs text-ctp-yellow">
            <p className="flex-1">
              You are signed out of GitHub. What you typed stays here.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              // From this blade: it opens next to the form, not in its place
              onClick={() => openBlade("ext:github:sign-in", {})}
            >
              Sign In
            </Button>
          </div>
        )}

        {isDetached && (
          <p className="text-xs text-ctp-yellow">
            No branch is checked out. Switch to the branch to propose first.
          </p>
        )}

        {infoError && (
          <p role="alert" className="text-xs text-ctp-yellow">
            Could not prepare the form from the commits: {infoError}. Check the
            base branch and fill it in by hand.
          </p>
        )}

        {/* Same branch warning */}
        {isSameBranch && (
          <p className="text-xs text-ctp-yellow">
            Cannot create a PR from the same branch.
          </p>
        )}

        {/* Title */}
        <div>
          <label
            htmlFor="pr-title"
            className="block text-xs font-medium text-ctp-subtext1 mb-1"
          >
            Title
          </label>
          <input
            id="pr-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            disabled={isLoadingInfo}
            className="w-full bg-ctp-mantle border border-ctp-surface1 rounded px-3 py-2 text-sm text-ctp-text placeholder:text-ctp-overlay0 focus:outline-none focus:border-ctp-blue"
            placeholder="Pull request title"
          />
        </div>

        {/* Description */}
        <div>
          <label
            htmlFor="pr-body"
            className="block text-xs font-medium text-ctp-subtext1 mb-1"
          >
            Description
          </label>
          <textarea
            id="pr-body"
            rows={8}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            disabled={isLoadingInfo}
            className="w-full bg-ctp-mantle border border-ctp-surface1 rounded px-3 py-2 text-sm text-ctp-text font-mono placeholder:text-ctp-overlay0 focus:outline-none focus:border-ctp-blue resize-none"
            placeholder="Describe your changes..."
          />
        </div>

        {/* Draft toggle */}
        <div className="flex items-center gap-2">
          <ToggleSwitch
            checked={isDraft}
            onChange={setIsDraft}
            aria-label="Create as draft"
          />
          <span className="text-xs text-ctp-subtext0">Create as draft</span>
        </div>

        {/* Submit button */}
        <Button
          type="submit"
          disabled={!canSubmit}
          loading={mutation.isPending}
          loadingText="Creating..."
          className="w-full"
        >
          <GitPullRequestCreate className="w-4 h-4 mr-1.5" />
          Create Pull Request
        </Button>
      </form>
    </div>
  );
}

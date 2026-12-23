/**
 * Issue list blade with state filter tabs and infinite scroll.
 *
 * Displays a paginated list of issues for the selected GitHub remote.
 * Uses Virtuoso for efficient rendering and useInfiniteQuery for
 * automatic page fetching. State filter tabs switch between
 * open/closed/all views. PRs are filtered out by the backend.
 */

import { CircleDot } from "lucide-react";
import { useState } from "react";
import { Virtuoso } from "react-virtuoso";
import { useOpenChildProps } from "@/framework/layout/bladeContext";
import { BladeContentEmpty } from "../../../core/blades/_shared/BladeContentEmpty";
import { BladeContentError } from "../../../core/blades/_shared/BladeContentError";
import { BladeContentLoading } from "../../../core/blades/_shared/BladeContentLoading";
import { useBladeNavigation } from "../../../core/hooks/useBladeNavigation";
import { LabelPill } from "../components/LabelPill";
import { ListFooter } from "../components/ListFooter";
import { StatusBadge } from "../components/StatusBadge";
import { TimeAgo } from "../components/TimeAgo";
import { useGitHubStore } from "../githubStore";
import { useIssueList } from "../hooks/useGitHubQuery";

type StateFilter = "open" | "closed" | "all";

const FILTER_TABS: { label: string; value: StateFilter }[] = [
  { label: "Open", value: "open" },
  { label: "Closed", value: "closed" },
  { label: "All", value: "all" },
];

export function IssueListBlade() {
  const [stateFilter, setStateFilter] = useState<StateFilter>("open");
  const { detectedRemotes, selectedRemoteIndex } = useGitHubStore();
  const remote = detectedRemotes[selectedRemoteIndex];
  const { openBlade } = useBladeNavigation();

  if (!remote) {
    return (
      <BladeContentEmpty
        icon={CircleDot}
        message="No GitHub remote detected"
        detail="Open a repository with a GitHub remote to view issues."
      />
    );
  }

  return (
    <div className="flex flex-col h-full">
      {/* Remote selector (only if multiple remotes) */}
      {detectedRemotes.length > 1 && (
        <div className="px-3 pt-2">
          <select
            aria-label="Repository"
            value={selectedRemoteIndex}
            onChange={(e) =>
              useGitHubStore
                .getState()
                .setSelectedRemote(Number(e.target.value))
            }
            className="w-full text-xs bg-ctp-surface0 text-ctp-text border border-ctp-surface1 rounded px-2 py-1"
          >
            {detectedRemotes.map((r, i) => (
              <option key={r.remoteName} value={i}>
                {r.owner}/{r.repo}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Filter tabs */}
      <div className="px-3 py-2" role="tablist" aria-label="Issue state filter">
        <div className="flex gap-1 bg-ctp-mantle rounded-lg p-0.5">
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={stateFilter === tab.value}
              onClick={() => setStateFilter(tab.value)}
              className={`flex-1 text-xs py-1.5 rounded-md transition-colors ${
                stateFilter === tab.value
                  ? "bg-ctp-surface1 text-ctp-text font-medium"
                  : "text-ctp-overlay0 hover:text-ctp-subtext1 hover:bg-ctp-surface0"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* List area */}
      <div className="flex-1 min-h-0">
        <IssueList
          owner={remote.owner}
          repo={remote.repo}
          state={stateFilter}
          onSelect={(issue) =>
            openBlade(
              "ext:github:issue",
              { owner: remote.owner, repo: remote.repo, number: issue.number },
              `#${issue.number} ${issue.title}`,
            )
          }
        />
      </div>
    </div>
  );
}

interface IssueListInnerProps {
  owner: string;
  repo: string;
  state: StateFilter;
  onSelect: (issue: { number: number; title: string }) => void;
}

function IssueList({ owner, repo, state, onSelect }: IssueListInnerProps) {
  const openNumber = useOpenChildProps("ext:github:issue")?.number;
  const query = useIssueList(owner, repo, state);
  const issues = query.data?.pages.flatMap((p) => p.items) ?? [];

  if (query.isLoading) return <BladeContentLoading />;

  if (query.error && issues.length === 0) {
    return (
      <BladeContentError
        message="Failed to load issues"
        detail={
          query.error instanceof Error ? query.error.message : "Unknown error"
        }
        onRetry={() => query.refetch()}
      />
    );
  }

  if (issues.length === 0) {
    return (
      <BladeContentEmpty
        icon={CircleDot}
        message={`No ${state === "all" ? "" : `${state} `}issues`}
      />
    );
  }

  return (
    <Virtuoso
      data={issues}
      endReached={() => {
        if (
          query.hasNextPage &&
          !query.isFetchingNextPage &&
          !query.isFetchNextPageError
        ) {
          query.fetchNextPage();
        }
      }}
      itemContent={(_index, issue) => (
        <button
          type="button"
          aria-current={openNumber === issue.number || undefined}
          onClick={() => onSelect(issue)}
          className="w-full text-left px-3 py-2.5 border-b border-ctp-surface0 hover:bg-ctp-surface0/50 aria-[current]:bg-ctp-blue/20 transition-colors"
        >
          <div className="flex items-start gap-2">
            <div className="pt-0.5 shrink-0">
              <StatusBadge state={issue.state} type="issue" />
            </div>
            <div className="flex-1 min-w-0">
              <p
                dir="auto"
                className="text-left text-sm text-ctp-text truncate"
              >
                {issue.title}
              </p>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-xs text-ctp-overlay0">
                <span className="text-ctp-subtext0">#{issue.number}</span>
                <span>{issue.authorLogin}</span>
                <TimeAgo date={issue.createdAt} />
                {issue.labels.slice(0, 3).map((label) => (
                  <LabelPill
                    key={label.name}
                    name={label.name}
                    color={label.color}
                  />
                ))}
                {issue.assigneeLogins.length > 0 && (
                  <span className="text-ctp-subtext0 truncate">
                    {issue.assigneeLogins.join(", ")}
                  </span>
                )}
              </div>
            </div>
          </div>
        </button>
      )}
      components={{
        Footer: () => <ListFooter query={query} />,
      }}
    />
  );
}

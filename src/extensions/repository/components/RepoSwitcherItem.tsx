import { Check, FolderGit, Pin } from "lucide-react";
import { cn } from "@/framework/lib/utils";

export interface RepoItemData {
  path: string;
  name: string;
}

interface RepoSwitcherItemProps {
  id?: string;
  repo: RepoItemData;
  isPinned: boolean;
  isCurrent: boolean;
  isHighlighted: boolean;
  onSelect: () => void;
  onTogglePin: () => void;
}

function abbreviatePath(fullPath: string): string {
  const home = fullPath.startsWith("/Users/")
    ? fullPath.replace(/^\/Users\/[^/]+/, "~")
    : fullPath;
  const segments = home.split("/").filter(Boolean);
  if (segments.length <= 2) return home;
  return segments.slice(-2).join("/");
}

export function RepoSwitcherItem({
  id,
  repo,
  isPinned,
  isCurrent,
  isHighlighted,
  onSelect,
  onTogglePin,
}: RepoSwitcherItemProps) {
  return (
    <div
      role="presentation"
      className={cn(
        "group/item w-full flex items-center pr-3 rounded transition-colors",
        isHighlighted ? "bg-ctp-surface0" : "hover:bg-ctp-surface0/50",
      )}
    >
      <div
        id={id}
        role="option"
        aria-selected={isHighlighted}
        className="flex-1 min-w-0 flex items-center gap-3 px-3 py-2 cursor-pointer"
        onClick={onSelect}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect();
          }
        }}
        tabIndex={-1}
      >
        <FolderGit className="w-4 h-4 text-ctp-subtext0 shrink-0" />
        <div className="flex-1 min-w-0 text-left">
          <div className="text-sm font-medium text-ctp-text truncate">
            {repo.name}
          </div>
          <div className="text-xs text-ctp-overlay0 truncate">
            {abbreviatePath(repo.path)}
          </div>
        </div>
        {isCurrent && (
          <Check
            className="w-4 h-4 text-ctp-green shrink-0"
            aria-label="Current repository"
          />
        )}
      </div>
      <button
        type="button"
        onClick={onTogglePin}
        className={cn(
          "p-1 rounded transition-colors shrink-0",
          isPinned
            ? "text-ctp-blue hover:text-ctp-sapphire"
            : "text-ctp-overlay0 opacity-0 group-hover/item:opacity-100 focus-visible:opacity-100 hover:text-ctp-subtext0",
          isPinned && "opacity-100",
        )}
        title={isPinned ? "Unpin repository" : "Pin repository"}
        aria-label={isPinned ? "Unpin repository" : "Pin repository"}
      >
        <Pin className={cn("w-3.5 h-3.5", isPinned && "fill-current")} />
      </button>
    </div>
  );
}

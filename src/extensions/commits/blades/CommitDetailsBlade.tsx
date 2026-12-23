import { useQuery } from "@tanstack/react-query";
import { Check, Clock, Copy, GitCommit, Loader2, User } from "lucide-react";
import { useState } from "react";
import { fullDate } from "@/core/lib/commitDate";
import { copyText } from "@/core/lib/copyText";
import { useBlade } from "@/framework/layout/bladeContext";
import { toast } from "@/framework/stores/toast";
import { commands } from "../../../bindings";
import { FileTreeBlade } from "../../../core/blades/_shared/FileTreeBlade";
import { useBladeNavigation } from "../../../core/hooks/useBladeNavigation";
import { getErrorMessage } from "../../../core/lib/errors";

/** Path of the file shown in the blade opened from this one. */
function useOpenFile(): string | undefined {
  const props = useBlade()?.child?.props as
    | { filePath?: string; source?: { filePath?: string } }
    | undefined;
  return props?.source?.filePath ?? props?.filePath;
}

interface CommitDetailsBladeProps {
  oid: string;
}

export function CommitDetailsBlade({ oid }: CommitDetailsBladeProps) {
  const { openDiff } = useBladeNavigation();
  const openFile = useOpenFile();
  const [copied, setCopied] = useState(false);

  const {
    data: result,
    isLoading,
    error,
  } = useQuery({
    queryKey: ["commitDetails", oid],
    queryFn: () => commands.getCommitDetails(oid),
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-full">
        <Loader2 className="w-5 h-5 animate-spin text-ctp-overlay1" />
      </div>
    );
  }

  if (error || !result || result.status === "error") {
    const reason =
      result?.status === "error"
        ? getErrorMessage(result.error)
        : error?.message;
    return (
      <div className="flex items-center justify-center h-full text-ctp-red text-sm">
        Failed to load commit details{reason && `: ${reason}`}
      </div>
    );
  }

  const details = result.data;
  const [subject, ...bodyLines] = details.message.split("\n");
  const body = bodyLines.join("\n").trim();

  const handleCopySha = async () => {
    if (!(await copyText(details.oid))) return;
    setCopied(true);
    toast.success("SHA copied to clipboard");
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="h-full overflow-y-auto p-4 space-y-4">
      {/* Commit message */}
      <div>
        <h3 dir="auto" className="text-base font-medium text-ctp-text">
          {subject}
        </h3>
        {body && (
          <p
            dir="auto"
            className="text-sm text-ctp-subtext0 mt-2 whitespace-pre-wrap"
          >
            {body}
          </p>
        )}
      </div>

      {/* Metadata card */}
      <div className="bg-ctp-surface0/30 rounded-lg p-3 space-y-2">
        <div className="flex items-center gap-2 text-sm text-ctp-subtext1">
          <User className="w-4 h-4 shrink-0" />
          <span>
            {details.authorName} &lt;{details.authorEmail}&gt;
          </span>
        </div>

        <div className="flex items-center gap-2 text-sm text-ctp-subtext1">
          <Clock className="w-4 h-4 shrink-0" />
          <span>{fullDate(details.authorTimestampMs)}</span>
        </div>

        <div className="flex items-center gap-2">
          <GitCommit className="w-4 h-4 shrink-0 text-ctp-overlay1" />
          <button
            onClick={handleCopySha}
            className="font-mono text-xs text-ctp-overlay1 hover:text-ctp-text transition-colors flex min-w-0 items-center gap-1"
            title="Copy full SHA"
          >
            <span className="truncate">{details.oid}</span>
            {copied ? (
              <Check className="w-3 h-3 shrink-0 text-ctp-green" />
            ) : (
              <Copy className="w-3 h-3 shrink-0" />
            )}
          </button>
        </div>

        {details.parentOids.length > 0 && (
          <div className="text-sm text-ctp-overlay0">
            <span>
              {details.parentOids.length === 1 ? "Parent: " : "Parents: "}
            </span>
            <span className="font-mono text-xs">
              {details.parentOids.map((p) => p.substring(0, 7)).join(", ")}
            </span>
          </div>
        )}

        {details.committerName !== details.authorName && (
          <div className="flex items-center gap-2 text-sm text-ctp-overlay0">
            <User className="w-4 h-4 shrink-0" />
            <span>
              Committer: {details.committerName} &lt;{details.committerEmail}
              &gt;
            </span>
          </div>
        )}
      </div>

      {/* Files changed */}
      {details.filesChanged.length > 0 && (
        <FileTreeBlade
          files={details.filesChanged}
          onSelectFile={(filePath) => openDiff(oid, filePath)}
          selectedFile={openFile}
        />
      )}
    </div>
  );
}

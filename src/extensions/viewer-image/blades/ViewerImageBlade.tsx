import { useQuery } from "@tanstack/react-query";
import { ImageIcon, Loader2 } from "lucide-react";
import { useState } from "react";
import { commands } from "../../../bindings";
import { getErrorMessage } from "../../../core/lib/errors";
import { useGitOpsStore } from "../../../core/stores/domain/git-ops";

interface ViewerImageBladeProps {
  filePath: string;
  /** If provided, load image from this commit; otherwise load from working tree */
  oid?: string;
}

export function ViewerImageBlade({ filePath, oid }: ViewerImageBladeProps) {
  const repoPath = useGitOpsStore((s) => s.repoStatus?.repoPath);
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null);
  const {
    data: src,
    isLoading,
    error,
  } = useQuery({
    queryKey: ["repoFile", repoPath, filePath, "image", oid],
    queryFn: async () => {
      const result = oid
        ? await commands.getCommitFileBase64(oid, filePath)
        : await commands.getFileBase64(filePath);
      if (result.status === "error")
        throw new Error(getErrorMessage(result.error));
      return result.data;
    },
    staleTime: 0,
    retry: false,
  });

  if (isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center bg-ctp-mantle">
        <Loader2 className="w-6 h-6 animate-spin text-ctp-overlay0" />
      </div>
    );
  }

  if (error || !src || src === brokenSrc) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-ctp-mantle gap-2">
        <ImageIcon className="w-8 h-8 text-ctp-overlay0" />
        <p className="text-ctp-overlay1 text-sm">
          {error?.message ??
            (src
              ? "This file is not a valid image"
              : "Image preview not available")}
        </p>
        <p className="text-ctp-overlay0 text-xs">{filePath}</p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden h-full">
      {/* Toolbar */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-ctp-surface0 bg-ctp-crust shrink-0">
        <ImageIcon className="w-4 h-4 text-ctp-overlay1" />
        <span className="text-sm text-ctp-subtext1 truncate flex-1">
          {filePath}
        </span>
      </div>

      {/* Image */}
      <div className="flex-1 min-h-0 flex items-center justify-center bg-ctp-mantle p-4 overflow-auto">
        <img
          src={src}
          alt={filePath.split("/").pop() || "Image"}
          onError={() => setBrokenSrc(src)}
          className="max-w-full max-h-full object-contain rounded shadow-lg"
        />
      </div>
    </div>
  );
}

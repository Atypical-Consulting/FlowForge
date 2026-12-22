import { useMutation } from "@tanstack/react-query";
import { Channel } from "@tauri-apps/api/core";
import { homeDir } from "@tauri-apps/api/path";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen, GitFork, Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/framework/lib/utils";
import { toast } from "@/framework/stores/toast";
import {
  type CloneProgress as CloneProgressType,
  commands,
} from "../../../bindings";
import { Button } from "../../../core/components/ui/button";
import { useRecentRepos } from "../../../core/hooks/useRecentRepos";
import {
  useGitOpsStore as useCloneStore,
  useGitOpsStore as useRepositoryStore,
} from "../../../core/stores/domain/git-ops";
import { CloneProgress } from "./CloneProgress";

/** Addresses Git can clone from: a URL, user@host:path, or a local path */
const REPO_ADDRESS =
  /^((https?|ssh|git|file):\/\/|[^\s/:@]+@[^\s/:]+:|\/|[a-z]:[/\\]).+/i;

/** Name of the folder to clone into: the last segment, without ".git" */
function extractRepoName(url: string): string | null {
  const match = url.match(/[/\\:]([^/\\:]+?)(?:\.git)?$/);
  return match ? match[1] : null;
}

/** Check if running on Windows */
function isWindows(): boolean {
  return navigator.platform.toLowerCase().includes("win");
}

/** Folder that new clones go into by default (nothing expands a "~" for us) */
async function getDefaultParent(): Promise<string> {
  return isWindows() ? "C:\\repo" : `${await homeDir()}/repo`;
}

/** Append a folder name to a path, with the separator the path uses */
function joinPath(parent: string, name: string): string {
  const separator = parent.includes("\\") ? "\\" : "/";
  return `${parent.replace(/[/\\]$/, "")}${separator}${name}`;
}

interface CloneFormProps {
  onCancel?: () => void;
}

export function CloneForm({ onCancel }: CloneFormProps) {
  const [urlInput, setUrl] = useState("");
  // Pasted addresses often come with spaces or a trailing slash
  const url = urlInput.trim().replace(/[/\\]+$/, "");
  const [defaultParent, setDefaultParent] = useState("");
  const [pickedParent, setPickedParent] = useState<string | null>(null);
  const {
    cloneIsCloning: isCloning,
    cloneProgress: progress,
    startClone,
    updateCloneProgress: updateProgress,
    finishClone,
    setCloneError: setError,
    resetClone: reset,
  } = useCloneStore();
  const { openRepository } = useRepositoryStore();
  const { addRecentRepo } = useRecentRepos();

  useEffect(() => {
    getDefaultParent()
      .then(setDefaultParent)
      .catch((e) => console.error("Failed to find the home folder:", e));
  }, []);

  // The clone gets its own folder inside the chosen (or default) one
  const repoName = extractRepoName(url);
  const parent = pickedParent ?? (repoName ? defaultParent : "");
  const destination = parent && repoName ? joinPath(parent, repoName) : parent;

  const cloneMutation = useMutation({
    mutationFn: async () => {
      startClone();

      const channel = new Channel<CloneProgressType>();
      channel.onmessage = (event) => {
        updateProgress(event);
      };

      const result = await commands.cloneRepository(url, destination, channel);
      if (result.status === "error") {
        throw new Error(
          typeof result.error === "object" && "message" in result.error
            ? String(result.error.message)
            : "Clone failed",
        );
      }
      return result.data;
    },
    onSuccess: async (clonedPath) => {
      finishClone();
      toast.success(`Cloned to ${clonedPath}`);

      // Auto-open the cloned repository
      try {
        await openRepository(clonedPath);
        await addRecentRepo(clonedPath);
      } catch (e) {
        console.error("Failed to open cloned repository:", e);
      }
    },
    onError: (error) => {
      setError(String(error));
      toast.error(`Clone failed: ${String(error)}`);
    },
  });

  const handleBrowse = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "Select Clone Destination",
      });

      if (selected && typeof selected === "string") {
        setPickedParent(selected);
      }
    } catch (e) {
      console.error("Failed to open folder picker:", e);
    }
  };

  const handleClone = () => {
    cloneMutation.mutate();
  };

  const handleCancel = () => {
    reset();
    onCancel?.();
  };

  const isValidUrl = REPO_ADDRESS.test(url);
  const canClone = isValidUrl && !!repoName && !!parent && !isCloning;

  // Show progress view only while actively cloning (not after finished)
  if (isCloning) {
    return (
      <div className="space-y-4">
        <CloneProgress progress={progress} isCloning={isCloning} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-ctp-text flex items-center gap-2">
          <GitFork className="w-4 h-4" />
          Clone Repository
        </h3>
        {onCancel && (
          <button
            type="button"
            onClick={handleCancel}
            aria-label="Close"
            className="p-1 hover:bg-ctp-surface0 rounded"
          >
            <X className="w-4 h-4 text-ctp-overlay1" />
          </button>
        )}
      </div>

      {/* URL Input */}
      <div className="space-y-1.5">
        <label htmlFor="clone-url" className="text-xs text-ctp-overlay1">
          Repository URL
        </label>
        <input
          id="clone-url"
          type="text"
          value={urlInput}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://github.com/user/repo.git"
          className={cn(
            "w-full px-3 py-2 text-sm bg-ctp-mantle border border-ctp-surface1",
            "rounded focus:outline-none focus:border-ctp-blue",
            "text-ctp-text placeholder:text-ctp-overlay0",
          )}
        />
      </div>

      {/* Destination */}
      <div className="space-y-1.5">
        <label htmlFor="clone-dest" className="text-xs text-ctp-overlay1">
          Destination Folder
        </label>
        <div className="flex gap-2">
          <input
            id="clone-dest"
            type="text"
            value={destination}
            readOnly
            placeholder="Select folder..."
            className={cn(
              "flex-1 px-3 py-2 text-sm bg-ctp-mantle border border-ctp-surface1",
              "rounded focus:outline-none text-ctp-text placeholder:text-ctp-overlay0",
            )}
          />
          <Button
            variant="outline"
            onClick={handleBrowse}
            aria-label="Choose folder"
          >
            <FolderOpen className="w-4 h-4" />
          </Button>
        </div>
      </div>

      {/* Clone Button */}
      <Button onClick={handleClone} disabled={!canClone} className="w-full">
        {cloneMutation.isPending ? (
          <>
            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            Cloning...
          </>
        ) : (
          <>
            <GitFork className="w-4 h-4 mr-2" />
            Clone
          </>
        )}
      </Button>

      {!isValidUrl && url.length > 0 && (
        <p className="text-xs text-ctp-yellow">
          Enter a URL (https://, ssh://), an SSH address (git@host:path) or a
          local path
        </p>
      )}
    </div>
  );
}

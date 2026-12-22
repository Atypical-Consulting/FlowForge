import { AlertTriangle } from "lucide-react";
import { useState } from "react";
import { Button } from "@/core/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/core/components/ui/dialog";
import { cn } from "@/framework/lib/utils";
import { toast } from "@/framework/stores/toast";
import type { GitflowConfig } from "../../../bindings";
import { refreshRepositoryState } from "../../../core/lib/repositoryRefresh";
import { useGitOpsStore as useGitflowStore } from "../../../core/stores/domain/git-ops";

interface InitGitflowDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function InitGitflowDialog({
  open,
  onOpenChange,
}: InitGitflowDialogProps) {
  const {
    gitflowStatus: status,
    initGitflow,
    gitflowError: error,
    clearGitflowError: clearError,
  } = useGitflowStore();

  // Prefer the names of the branches that exist
  const detected = status?.context.config;

  const [config, setConfig] = useState<GitflowConfig>({
    mainBranch:
      // A clone can have develop alone; main is then still on the remote
      (status?.context.hasMain ||
      status?.currentBranch === detected?.developBranch
        ? detected?.mainBranch
        : status?.currentBranch) || "main",
    developBranch: detected?.developBranch ?? "develop",
    featurePrefix: detected?.featurePrefix ?? "feature/",
    releasePrefix: detected?.releasePrefix ?? "release/",
    hotfixPrefix: detected?.hotfixPrefix ?? "hotfix/",
  });
  const [pushDevelop, setPushDevelop] = useState(true);
  // Not the flag of the store: it is also up while the list is refreshed
  const [isLoading, setIsLoading] = useState(false);

  const handleClose = () => {
    clearError();
    onOpenChange(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;

    // Validate prefixes end with /
    if (
      !config.featurePrefix.endsWith("/") ||
      !config.releasePrefix.endsWith("/") ||
      !config.hotfixPrefix.endsWith("/")
    ) {
      toast.error("Prefixes must end with /");
      return;
    }

    setIsLoading(true);
    const result = await initGitflow(config, pushDevelop);
    // Kept up while the view is refreshed, up to the end of the dialog
    if (!result) setIsLoading(false);
    if (result) {
      // Init may switch to develop: refresh header branch, branch list, queries...
      await refreshRepositoryState().catch((e: Error) =>
        toast.error(`The view could not be refreshed: ${e.message}`),
      );
      toast.success(
        result.switchedToDevelop
          ? `Gitflow initialized! Switched to ${config.developBranch} branch.`
          : `Gitflow initialized! Already on ${config.developBranch} branch.`,
      );
      if (result.pushError) {
        toast.error(
          `${config.developBranch} was not pushed: ${result.pushError}`,
        );
      }
      handleClose();
    }
  };

  const updateConfig = (field: keyof GitflowConfig, value: string) => {
    setConfig((prev) => ({ ...prev, [field]: value }));
  };

  // Check if develop already exists with a different name
  const developExists = status?.context.hasDevelop;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) handleClose();
        else onOpenChange(true);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Initialize Gitflow</DialogTitle>
        </DialogHeader>

        <DialogDescription className="mb-4">
          Configure branch naming conventions for this repository.
        </DialogDescription>

        {developExists && (
          <div className="flex items-start gap-2 p-3 mb-4 bg-ctp-yellow/10 border border-ctp-yellow/30 rounded-lg">
            <AlertTriangle className="w-4 h-4 text-ctp-yellow shrink-0 mt-0.5" />
            <p className="text-sm text-ctp-yellow">
              A '{detected?.developBranch ?? "develop"}' branch already exists.
              It will be used as the develop branch.
            </p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Branch Names */}
          <div className="space-y-3">
            <h4 className="text-xs text-ctp-overlay0 uppercase tracking-wider">
              Branch Names
            </h4>

            <div>
              <label
                htmlFor="main-branch"
                className="block text-sm text-ctp-overlay1 mb-1.5"
              >
                Main branch
              </label>
              <input
                id="main-branch"
                type="text"
                value={config.mainBranch}
                onChange={(e) => updateConfig("mainBranch", e.target.value)}
                placeholder="main"
                className={cn(
                  "w-full px-3 py-2 bg-ctp-surface0 border border-ctp-surface1 rounded text-sm",
                  "focus:outline-none focus:border-ctp-blue focus:ring-1 focus:ring-ctp-blue",
                )}
              />
            </div>

            <div>
              <label
                htmlFor="develop-branch"
                className="block text-sm text-ctp-overlay1 mb-1.5"
              >
                Develop branch
              </label>
              <input
                id="develop-branch"
                type="text"
                value={config.developBranch}
                onChange={(e) => updateConfig("developBranch", e.target.value)}
                placeholder="develop"
                className={cn(
                  "w-full px-3 py-2 bg-ctp-surface0 border border-ctp-surface1 rounded text-sm",
                  "focus:outline-none focus:border-ctp-blue focus:ring-1 focus:ring-ctp-blue",
                )}
              />
            </div>
          </div>

          {/* Prefixes */}
          <div className="space-y-3">
            <h4 className="text-xs text-ctp-overlay0 uppercase tracking-wider">
              Branch Prefixes
            </h4>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="feature-prefix"
                  className="block text-sm text-ctp-overlay1 mb-1.5"
                >
                  Feature
                </label>
                <input
                  id="feature-prefix"
                  type="text"
                  value={config.featurePrefix}
                  onChange={(e) =>
                    updateConfig("featurePrefix", e.target.value)
                  }
                  placeholder="feature/"
                  className={cn(
                    "w-full px-3 py-2 bg-ctp-surface0 border border-ctp-surface1 rounded text-sm",
                    "focus:outline-none focus:border-ctp-blue focus:ring-1 focus:ring-ctp-blue",
                    !config.featurePrefix.endsWith("/") && "border-ctp-red",
                  )}
                />
              </div>

              <div>
                <label
                  htmlFor="release-prefix"
                  className="block text-sm text-ctp-overlay1 mb-1.5"
                >
                  Release
                </label>
                <input
                  id="release-prefix"
                  type="text"
                  value={config.releasePrefix}
                  onChange={(e) =>
                    updateConfig("releasePrefix", e.target.value)
                  }
                  placeholder="release/"
                  className={cn(
                    "w-full px-3 py-2 bg-ctp-surface0 border border-ctp-surface1 rounded text-sm",
                    "focus:outline-none focus:border-ctp-blue focus:ring-1 focus:ring-ctp-blue",
                    !config.releasePrefix.endsWith("/") && "border-ctp-red",
                  )}
                />
              </div>

              <div>
                <label
                  htmlFor="hotfix-prefix"
                  className="block text-sm text-ctp-overlay1 mb-1.5"
                >
                  Hotfix
                </label>
                <input
                  id="hotfix-prefix"
                  type="text"
                  value={config.hotfixPrefix}
                  onChange={(e) => updateConfig("hotfixPrefix", e.target.value)}
                  placeholder="hotfix/"
                  className={cn(
                    "w-full px-3 py-2 bg-ctp-surface0 border border-ctp-surface1 rounded text-sm",
                    "focus:outline-none focus:border-ctp-blue focus:ring-1 focus:ring-ctp-blue",
                    !config.hotfixPrefix.endsWith("/") && "border-ctp-red",
                  )}
                />
              </div>
            </div>
          </div>

          {/* Push option */}
          <label className="flex items-center gap-2 text-sm text-ctp-overlay1 cursor-pointer">
            <input
              type="checkbox"
              checked={pushDevelop}
              onChange={(e) => setPushDevelop(e.target.checked)}
              className="rounded border-ctp-surface2 bg-ctp-surface0 text-ctp-blue focus:ring-ctp-blue"
            />
            Push develop branch to remote
          </label>

          {error && (
            <p role="alert" className="text-ctp-red text-sm">
              {error}
            </p>
          )}

          <DialogFooter className="pt-2">
            <Button type="button" variant="ghost" onClick={handleClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                !config.mainBranch.trim() ||
                !config.developBranch.trim() ||
                isLoading
              }
            >
              {isLoading ? "Initializing..." : "Initialize Gitflow"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

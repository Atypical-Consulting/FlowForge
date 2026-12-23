import { Folder } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../../core/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../core/components/ui/dialog";
import { Input } from "../../../core/components/ui/input";
import { pickFolder } from "../../../core/lib/pickFolder";
import {
  useGitOpsStore as useBranchStore,
  useGitOpsStore as useWorktreeStore,
} from "../../../core/stores/domain/git-ops";
import { validateBranchName } from "../../branches/lib/validateBranchName";

interface CreateWorktreeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CreateWorktreeDialog({
  open: isOpen,
  onOpenChange,
}: CreateWorktreeDialogProps) {
  const { branchList: branches, loadBranches } = useBranchStore();
  const {
    createWorktree,
    worktreeMutationError: submitError,
    clearWorktreeError: clearError,
  } = useWorktreeStore();

  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [selectedBranch, setSelectedBranch] = useState<string>("");
  const [createNewBranch, setCreateNewBranch] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");
  // Not the flag of the store: it is also up while the list is refreshed
  const [isLoading, setIsLoading] = useState(false);

  const branchToCreate = newBranchName.trim();
  const branchError =
    createNewBranch && branchToCreate
      ? validateBranchName(branchToCreate)
      : null;
  const error = branchError ?? submitError;
  const canSubmit =
    !!name.trim() &&
    !!path.trim() &&
    !isLoading &&
    (!createNewBranch || (!!branchToCreate && !branchError));

  // Load branches when dialog opens
  useEffect(() => {
    if (isOpen) {
      loadBranches();
      clearError();
    }
  }, [isOpen, loadBranches, clearError]);

  // Reset form when dialog closes
  useEffect(() => {
    if (!isOpen) {
      setName("");
      setPath("");
      setSelectedBranch("");
      setCreateNewBranch(false);
      setNewBranchName("");
    }
  }, [isOpen]);

  const handleSelectDirectory = async () => {
    const selected = await pickFolder("Select Worktree Location");
    if (selected) {
      setPath(selected);
      // Auto-fill name from directory name if empty
      if (!name) {
        const dirName = selected.split(/[/\\]/).pop() || "";
        setName(dirName);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setIsLoading(true);
    const result = await createWorktree({
      name: name.trim(),
      path: path.trim(),
      branch: createNewBranch ? branchToCreate : selectedBranch || null,
      createBranch: createNewBranch,
    });
    setIsLoading(false);

    if (result) {
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create Worktree</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Worktree Name */}
          <div>
            <label
              htmlFor="wt-name"
              className="block text-sm text-ctp-subtext0 mb-1"
            >
              Worktree Name
            </label>
            <Input
              id="wt-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="feature-worktree"
              autoFocus
            />
          </div>

          {/* Directory Selection */}
          <div>
            <label
              htmlFor="wt-path"
              className="block text-sm text-ctp-subtext0 mb-1"
            >
              Directory
            </label>
            <div className="flex gap-2">
              <Input
                id="wt-path"
                value={path}
                onChange={(e) => setPath(e.target.value)}
                placeholder="/path/to/worktree"
                className="flex-1"
              />
              <Button
                type="button"
                variant="secondary"
                onClick={handleSelectDirectory}
                aria-label="Choose directory"
              >
                <Folder className="w-4 h-4" />
              </Button>
            </div>
          </div>

          {/* Branch Selection */}
          <div>
            <p className="block text-sm text-ctp-subtext0 mb-1">Branch</p>

            <label className="flex items-center gap-2 text-sm mb-2">
              <input
                type="checkbox"
                checked={createNewBranch}
                onChange={(e) => setCreateNewBranch(e.target.checked)}
                className="rounded"
              />
              <span>Create new branch</span>
            </label>

            {createNewBranch ? (
              <Input
                aria-label="New branch name"
                value={newBranchName}
                onChange={(e) => setNewBranchName(e.target.value)}
                placeholder="new-branch-name"
              />
            ) : (
              <select
                aria-label="Branch"
                value={selectedBranch}
                onChange={(e) => setSelectedBranch(e.target.value)}
                className="w-full px-3 py-2 bg-ctp-surface0 border border-ctp-surface1 rounded text-sm focus:outline-none focus:border-ctp-blue"
              >
                <option value="">New branch named after the worktree</option>
                {branches.map((branch) => (
                  <option key={branch.name} value={branch.name}>
                    {branch.name}
                    {branch.isHead && " (current)"}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Error Display */}
          {error && (
            <p role="alert" className="text-ctp-red text-sm">
              {error}
            </p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {isLoading ? "Creating..." : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

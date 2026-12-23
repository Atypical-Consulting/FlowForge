import { useEffect, useState } from "react";
import { Button } from "@/core/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/core/components/ui/dialog";
import { Input } from "@/core/components/ui/input";
import { useGitOpsStore as useStashStore } from "@/core/stores/domain/git-ops";

interface StashDialogProps {
  onClose: () => void;
}

export function StashDialog({ onClose }: StashDialogProps) {
  const { saveStash, stashError: error, clearStashError } = useStashStore();
  const [message, setMessage] = useState("");
  // Not the flag of the store: it is also up while the list is refreshed
  const [isLoading, setIsLoading] = useState(false);
  const [includeUntracked, setIncludeUntracked] = useState(false);

  // Do not show an error left by an earlier apply, pop or drop.
  useEffect(() => {
    clearStashError();
  }, [clearStashError]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    setIsLoading(true);
    const success = await saveStash(message || null, includeUntracked);
    setIsLoading(false);
    if (success) onClose();
  };

  return (
    <Dialog open={true} onOpenChange={onClose}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Stash Changes</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="stash-message"
              className="block text-sm text-ctp-overlay1 mb-1"
            >
              Message (optional)
            </label>
            <Input
              id="stash-message"
              type="text"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="WIP: description"
            />
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={includeUntracked}
              onChange={(e) => setIncludeUntracked(e.target.checked)}
              className="rounded"
            />
            <span>Include untracked files</span>
          </label>

          {error && (
            <p role="alert" className="text-ctp-red text-sm">
              {error}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={isLoading}>
              {isLoading ? "Stashing..." : "Stash"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

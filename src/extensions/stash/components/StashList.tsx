import { Archive } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { EmptyState } from "@/core/components/ui/EmptyState";
import { useGitOpsStore as useStashStore } from "@/core/stores/domain/git-ops";
import { confirm } from "@/framework/stores/confirm";
import { StashDialog } from "./StashDialog";
import { StashItem } from "./StashItem";

interface StashListProps {
  showSaveDialog: boolean;
  onCloseSaveDialog: () => void;
}

export function StashList({
  showSaveDialog,
  onCloseSaveDialog,
}: StashListProps) {
  const {
    stashList: stashes,
    stashIsLoading: isLoading,
    stashError: error,
    loadStashes,
    applyStash,
    popStash,
    dropStash,
    clearStashError: clearError,
  } = useStashStore();

  useEffect(() => {
    loadStashes();
  }, [loadStashes]);

  const handleDrop = async (oid: string) => {
    const confirmed = await confirm({
      title: "Drop stash",
      description: "Drop this stash? This cannot be undone.",
      confirmLabel: "Drop",
      danger: true,
    });
    if (confirmed) {
      await dropStash(oid);
    }
  };

  return (
    <div className="flex flex-col">
      {error && (
        <div role="alert" className="p-3 bg-ctp-red/20 text-ctp-red text-sm">
          {error}
          <button type="button" onClick={clearError} className="ml-2 underline">
            dismiss
          </button>
        </div>
      )}

      <div className="p-2 space-y-1">
        {stashes.length === 0 ? (
          <EmptyState
            icon={<Archive className="w-full h-full" />}
            title="Nothing stashed!"
            description="Stash changes when you need a clean working tree without committing."
          />
        ) : (
          stashes.map((stash) => (
            <StashItem
              key={stash.oid}
              stash={stash}
              onApply={() => applyStash(stash.oid)}
              onPop={() => popStash(stash.oid)}
              onDrop={() => handleDrop(stash.oid)}
              disabled={isLoading}
            />
          ))
        )}
      </div>

      {/* Portalled: a closed sidebar section hides everything inside it. */}
      {showSaveDialog &&
        createPortal(
          <StashDialog onClose={onCloseSaveDialog} />,
          document.body,
        )}
    </div>
  );
}

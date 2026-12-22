import { Archive } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { SidebarListStatus } from "@/core/components/sidebar/SidebarListStatus";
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
    stashesLoaded: isLoaded,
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
      <SidebarListStatus
        name="stashes"
        error={error}
        isLoading={isLoading}
        isLoaded={isLoaded}
        onRetry={loadStashes}
        onDismiss={clearError}
      />

      <div className="p-2 space-y-1">
        {stashes.length === 0 && isLoaded ? (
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

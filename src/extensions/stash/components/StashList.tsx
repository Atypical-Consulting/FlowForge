import { Archive } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { SidebarListStatus } from "@/core/components/sidebar/SidebarListStatus";
import { EmptyState } from "@/core/components/ui/EmptyState";
import { useGitOpsStore as useStashStore } from "@/core/stores/domain/git-ops";
import { stashActions } from "../stashActions";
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
    clearStashError: clearError,
  } = useStashStore();

  useEffect(() => {
    loadStashes();
  }, [loadStashes]);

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
          stashes.map((stash) => {
            const { apply, pop, drop } = stashActions(stash.oid);
            return (
              <StashItem
                key={stash.oid}
                stash={stash}
                onApply={apply}
                onPop={pop}
                onDrop={drop}
              />
            );
          })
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

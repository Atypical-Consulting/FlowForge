import { Plus, Tag } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import type { TagInfo } from "@/bindings";
import { chunksOf, LazyRows } from "@/core/blades/_shared/LazyRows";
import { SidebarListStatus } from "@/core/components/sidebar/SidebarListStatus";
import { EmptyState } from "@/core/components/ui/EmptyState";
import { useGitOpsStore as useTagStore } from "@/core/stores/domain/git-ops";
import { openBlade } from "@/framework/layout/bladeOpener";
import { confirm } from "@/framework/stores/confirm";
import { CreateTagDialog } from "./CreateTagDialog";
import { TagItem } from "./TagItem";

/** One or two lines, and the gap before the next row. */
const heightOf = (tags: TagInfo[]) =>
  tags.reduce((sum, tag) => sum + (tag.message ? 48 : 32), 0);

interface TagListProps {
  showCreateDialog: boolean;
  onCloseCreateDialog: () => void;
  onOpenCreateDialog?: () => void;
}

export function TagList({
  showCreateDialog,
  onCloseCreateDialog,
  onOpenCreateDialog,
}: TagListProps) {
  const {
    tagList: tags,
    tagIsLoading: isLoading,
    tagsLoaded: isLoaded,
    tagError: error,
    loadTags,
    deleteTag,
    clearTagError: clearError,
  } = useTagStore();

  useEffect(() => {
    loadTags();
  }, [loadTags]);

  const handleDelete = async (name: string) => {
    const confirmed = await confirm({
      title: "Delete tag",
      description: `Delete tag "${name}"?`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!confirmed) return;
    await deleteTag(name);
  };

  return (
    <div className="flex flex-col">
      <SidebarListStatus
        name="tags"
        error={error}
        isLoading={isLoading}
        isLoaded={isLoaded}
        onRetry={loadTags}
        onDismiss={clearError}
      />

      <div className="p-2 space-y-1">
        {tags.length === 0 && isLoaded ? (
          <EmptyState
            icon={<Tag className="w-full h-full" />}
            title="No tags yet"
            description="Tags mark important points in history like releases."
            action={
              onOpenCreateDialog
                ? {
                    label: "Create Tag",
                    onClick: onOpenCreateDialog,
                    icon: <Plus className="w-3.5 h-3.5" />,
                  }
                : undefined
            }
          />
        ) : (
          chunksOf(tags).map((chunk, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a chunk is a position in the list
            <LazyRows key={i} height={heightOf(chunk)}>
              {() =>
                chunk.map((tag) => (
                  <TagItem
                    key={tag.name}
                    tag={tag}
                    // Lightweight tags point straight at a commit; annotated tags
                    // are peeled by the backend into `targetOid`.
                    onSelect={() =>
                      openBlade("commit-details", { oid: tag.targetOid })
                    }
                    onDelete={() => handleDelete(tag.name)}
                  />
                ))
              }
            </LazyRows>
          ))
        )}
      </div>

      {/* Portalled: a closed sidebar section hides everything inside it. */}
      {showCreateDialog &&
        createPortal(
          <CreateTagDialog
            onClose={onCloseCreateDialog}
            onCreated={loadTags}
          />,
          document.body,
        )}
    </div>
  );
}

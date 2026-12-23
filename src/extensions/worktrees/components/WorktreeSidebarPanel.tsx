import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CreateWorktreeDialog } from "./CreateWorktreeDialog";
import { DeleteWorktreeDialog } from "./DeleteWorktreeDialog";
import { WorktreePanel } from "./WorktreePanel";

export function WorktreeSidebarPanel() {
  const [showCreate, setShowCreate] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);

  // Listen for CustomEvent from renderAction "+" button
  useEffect(() => {
    const handler = () => setShowCreate(true);
    document.addEventListener("worktree:open-create-dialog", handler);
    return () =>
      document.removeEventListener("worktree:open-create-dialog", handler);
  }, []);

  return (
    <>
      <WorktreePanel onOpenDeleteDialog={setDeleteTarget} />
      {/* Portalled: a closed sidebar section hides everything inside it. */}
      {createPortal(
        <CreateWorktreeDialog open={showCreate} onOpenChange={setShowCreate} />,
        document.body,
      )}
      <DeleteWorktreeDialog
        worktreeName={deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      />
    </>
  );
}

import { useState } from "react";
import type {
  ToolbarAction,
  ToolbarActionStatus,
} from "@/framework/extension-system/toolbarRegistry";
import { toast } from "@/framework/stores/toast";
import { useGitOpsStore } from "../../stores/domain/git-ops";

/**
 * Run a toolbar action, and tell what it says and whether it is busy: either it says so through
 * `isLoading()`, re-read on every git store change since it reads that store
 * imperatively, or the promise it returned is still pending.
 */
export function useToolbarActionState(action: ToolbarAction) {
  const isLoading = useGitOpsStore(() => action.isLoading?.() ?? false);
  // As text, so that an equal status does not render again.
  const status: ToolbarActionStatus = JSON.parse(
    useGitOpsStore(() =>
      JSON.stringify(action.status?.() ?? { label: action.label }),
    ),
  );
  const [isRunning, setIsRunning] = useState(false);

  const run = async () => {
    try {
      const result = action.execute();
      if (!result) return;
      setIsRunning(true);
      await result;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      toast.error(`${action.label} failed: ${reason}`);
    } finally {
      setIsRunning(false);
    }
  };

  return { status, loading: isLoading || isRunning, run };
}

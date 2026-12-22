import { useState } from "react";
import type { ToolbarAction } from "@/framework/extension-system/toolbarRegistry";
import { useGitOpsStore } from "../../stores/domain/git-ops";

/**
 * Run a toolbar action and tell whether it is busy: either it says so through
 * `isLoading()`, re-read on every git store change since it reads that store
 * imperatively, or the promise it returned is still pending.
 */
export function useToolbarActionState(action: ToolbarAction) {
  const isLoading = useGitOpsStore(() => action.isLoading?.() ?? false);
  const [isRunning, setIsRunning] = useState(false);

  const run = async () => {
    const result = action.execute();
    if (!result) return;
    setIsRunning(true);
    try {
      await result;
    } finally {
      setIsRunning(false);
    }
  };

  return { loading: isLoading || isRunning, run };
}

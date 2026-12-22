import { Archive, Download, Loader2, Play, Trash2 } from "lucide-react";
import { useState } from "react";
import { parseStashMessage } from "@/core/lib/stash-utils";
import { useContextMenuRegistry } from "@/framework/extension-system/contextMenuRegistry";
import type { StashEntry } from "../../../bindings";

interface StashItemProps {
  stash: StashEntry;
  onApply: () => Promise<unknown> | undefined;
  onPop: () => Promise<unknown> | undefined;
  onDrop: () => Promise<unknown> | undefined;
}

export function StashItem({ stash, onApply, onPop, onDrop }: StashItemProps) {
  const [loadingAction, setLoadingAction] = useState<
    "apply" | "pop" | "drop" | null
  >(null);
  const isAnyLoading = loadingAction !== null;

  const handleAction = async (
    action: "apply" | "pop" | "drop",
    fn: () => Promise<unknown> | undefined,
  ) => {
    setLoadingAction(action);
    try {
      await fn();
    } finally {
      setLoadingAction(null);
    }
  };

  const parsed = parseStashMessage(stash.message);

  return (
    <div
      // The row itself is not clickable (apply/pop/drop are the hover buttons),
      // so use the default arrow rather than the I-beam text cursor.
      className="@container group flex items-center justify-between px-2 py-1 rounded-md cursor-default hover:bg-ctp-surface0"
      onContextMenu={(e) => {
        e.preventDefault();
        useContextMenuRegistry
          .getState()
          .showMenu({ x: e.clientX, y: e.clientY }, "stash-list", {
            location: "stash-list",
            stashIndex: stash.index,
            // Same callbacks the hover buttons use (drop keeps its confirm).
            actions: {
              apply: () => handleAction("apply", onApply),
              pop: () => handleAction("pop", onPop),
              drop: () => handleAction("drop", onDrop),
            },
          });
      }}
    >
      <div className="flex items-center gap-1.5 min-w-0 flex-1">
        <Archive className="w-3.5 h-3.5 shrink-0 text-ctp-overlay1" />
        <div className="min-w-0">
          <p dir="auto" className="truncate text-left text-sm text-ctp-text">
            {parsed.description}
          </p>
          <span className="block truncate text-xs text-ctp-overlay0">
            stash@{`{${stash.index}}`}
            {parsed.branch && (
              <span className="text-ctp-overlay1"> on {parsed.branch}</span>
            )}
          </span>
        </div>
      </div>
      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 @max-[13rem]:overflow-hidden @max-[13rem]:not-group-hover:not-group-focus-within:max-w-0 transition-opacity">
        <button
          type="button"
          onClick={() => handleAction("apply", onApply)}
          disabled={isAnyLoading}
          className="p-1 hover:bg-ctp-surface1 rounded text-ctp-overlay1 hover:text-ctp-text"
          title="Apply (keep stash)"
        >
          {loadingAction === "apply" ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Download className="w-3.5 h-3.5" />
          )}
        </button>
        <button
          type="button"
          onClick={() => handleAction("pop", onPop)}
          disabled={isAnyLoading}
          className="p-1 hover:bg-ctp-surface1 rounded text-ctp-overlay1 hover:text-ctp-green"
          title="Pop (apply and remove)"
        >
          {loadingAction === "pop" ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Play className="w-3.5 h-3.5" />
          )}
        </button>
        <button
          type="button"
          onClick={() => handleAction("drop", onDrop)}
          disabled={isAnyLoading}
          className="p-1 hover:bg-ctp-surface1 rounded text-ctp-overlay1 hover:text-ctp-red"
          title="Drop (discard)"
        >
          {loadingAction === "drop" ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Trash2 className="w-3.5 h-3.5" />
          )}
        </button>
      </div>
    </div>
  );
}

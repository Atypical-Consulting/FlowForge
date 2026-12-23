import type { InfiniteQueryObserverBaseResult } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "../../../core/components/ui/button";

/** Below an infinite list: progress of the next page, or its failure. */
export function ListFooter({
  query,
}: {
  query: Pick<
    InfiniteQueryObserverBaseResult,
    "isFetchingNextPage" | "isFetchNextPageError" | "error" | "fetchNextPage"
  >;
}) {
  if (query.isFetchingNextPage) {
    return (
      <div className="flex justify-center py-3">
        <Loader2 className="w-4 h-4 animate-spin text-ctp-overlay1" />
      </div>
    );
  }
  if (!query.isFetchNextPageError) return null;
  return (
    <div role="alert" className="flex items-center gap-2 px-3 py-2 text-xs">
      <span className="flex-1 text-ctp-red">
        Could not load more: {query.error?.message}
      </span>
      <Button
        variant="ghost"
        size="sm"
        onClick={(e) => {
          // This button goes away: leave the keyboard in the list
          e.currentTarget
            .closest<HTMLElement>("[data-virtuoso-scroller]")
            ?.focus();
          query.fetchNextPage();
        }}
      >
        Retry
      </Button>
    </div>
  );
}

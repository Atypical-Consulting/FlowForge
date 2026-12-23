interface SidebarListStatusProps {
  /** What the list holds, as in "Loading tags...". */
  name: string;
  error: string | null;
  isLoading: boolean;
  /** Whether the list was read once; it is unknown, not empty, before. */
  isLoaded: boolean;
  onRetry: () => void;
  onDismiss: () => void;
}

/** What went wrong with a list of the sidebar, or that it is on its way. */
export function SidebarListStatus({
  name,
  error,
  isLoading,
  isLoaded,
  onRetry,
  onDismiss,
}: SidebarListStatusProps) {
  if (error)
    return (
      <div role="alert" className="p-3 bg-ctp-red/20 text-ctp-red text-sm">
        {error}
        <button
          type="button"
          onClick={isLoaded ? onDismiss : onRetry}
          className="ml-2 underline"
        >
          {isLoaded ? "dismiss" : "Retry"}
        </button>
      </div>
    );
  if (isLoading && !isLoaded)
    return (
      <p role="status" className="p-3 text-ctp-subtext0 text-sm">
        Loading {name}...
      </p>
    );
  return null;
}

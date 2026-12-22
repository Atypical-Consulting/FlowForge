import { toast } from "@/framework/stores/toast";
import { getErrorMessage } from "../../../lib/errors";
import type { GitOpsStore } from "./index";

const latest = new Map<string, number>();

/**
 * Remember which repository is open now; the returned function tells whether
 * it still is. A reply that arrives after a switch belongs to the old one and
 * must be dropped.
 *
 * With a `request` name, a reply is also dropped once the same request was
 * made again: the backend may answer out of order.
 */
export function trackRepository(
  get: () => GitOpsStore,
  request?: string,
): () => boolean {
  const path = get().repoStatus?.repoPath;
  const id = request ? (latest.get(request) ?? 0) + 1 : 0;
  if (request) latest.set(request, id);
  return () =>
    get().repoStatus?.repoPath === path &&
    (!request || latest.get(request) === id);
}

/**
 * Like `trackRepository` for an operation that changes the repository: its
 * failure is announced when the panel it belongs to is gone after a switch.
 * The returned function tells whether that was the case.
 */
export function trackFailure(
  get: () => GitOpsStore,
): (error: Parameters<typeof getErrorMessage>[0]) => boolean {
  const isSameRepository = trackRepository(get);
  const name = get().repoStatus?.repoName;
  return (error) => {
    if (isSameRepository()) return false;
    toast.error(`${name}: ${getErrorMessage(error)}`);
    return true;
  };
}

/** For work that waits its turn: the result throws if the repository changed. */
export function pinRepository(get: () => GitOpsStore): () => void {
  const isSameRepository = trackRepository(get);
  return () => {
    if (!isSameRepository())
      throw new Error("another repository was opened meanwhile");
  };
}

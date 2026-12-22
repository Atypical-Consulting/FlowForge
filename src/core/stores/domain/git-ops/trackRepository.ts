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

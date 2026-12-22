import type { GitOpsStore } from "./index";

/**
 * Remember which repository is open now; the returned function tells whether
 * it still is. A reply that arrives after a switch belongs to the old one and
 * must be dropped.
 */
export function trackRepository(get: () => GitOpsStore): () => boolean {
  const path = get().repoStatus?.repoPath;
  return () => get().repoStatus?.repoPath === path;
}

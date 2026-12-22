import { useGitOpsStore } from "@/core/stores/domain/git-ops";
import { confirm } from "@/framework/stores/confirm";

/** What can be done with a stash, from its row or from the history. */
export const stashActions = (oid: string) => {
  const { applyStash, popStash, dropStash } = useGitOpsStore.getState();
  return {
    apply: () => applyStash(oid),
    pop: () => popStash(oid),
    drop: async () => {
      const confirmed = await confirm({
        title: "Drop stash",
        description: "Drop this stash? This cannot be undone.",
        confirmLabel: "Drop",
        danger: true,
      });
      return !confirmed || dropStash(oid);
    },
  };
};

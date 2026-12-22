import { type ActorRefFrom, createActor } from "xstate";
import { useGitOpsStore } from "../../../core/stores/domain/git-ops";
import { gitflowMachine } from "./gitflowMachine";

export type GitflowActorRef = ActorRefFrom<typeof gitflowMachine>;

// Module-level singleton actor — lives outside React lifecycle so it survives
// StrictMode double-mount and component re-renders without being stopped.
const _gitflowActor: GitflowActorRef = createActor(gitflowMachine);
_gitflowActor.start();

useGitOpsStore.subscribe((state, previous) => {
  const left = previous.repoStatus?.repoPath;
  if (left && state.repoStatus?.repoPath !== left)
    _gitflowActor.send({ type: "RESET" });
});

/** Get the module-level gitflow actor for non-React access. */
export function getGitflowActor(): GitflowActorRef {
  return _gitflowActor;
}

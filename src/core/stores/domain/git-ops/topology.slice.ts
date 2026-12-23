import type { StateCreator } from "zustand";
import { toast } from "@/framework/stores/toast";
import type {
  CommitGraph,
  CommitSummary,
  GraphRef,
  GraphScope,
} from "../../../../bindings";
import { commands } from "../../../../bindings";
import { getErrorMessage } from "../../../lib/errors";
import type { GitOpsStore } from "./index";
import { trackRepository } from "./trackRepository";
import type { GitOpsMiddleware } from "./types";

const FIRST_PAGE = 500;
/** The backend returns at most this many commits per call. */
const MAX_PAGE = 5000;

// Monotonic token guarding against stale async results. Any operation that
// resets/replaces the graph (resetTopology, loadGraph) bumps this token; an
// in-flight load captures the token before awaiting and discards its result if
// the token changed while it was suspended, preventing stale-data clobbering.
let topologyLoadToken = 0;

// The `loadGraph` in flight. Asked again meanwhile, it is not started over: on a
// slow disk, a repository whose files keep changing would never show its history.
let running: {
  token: number;
  scope: GraphScope;
  isSameRepository: () => boolean;
  again: boolean;
  done: Promise<void>;
} | null = null;

/** The refs and HEAD that go with the commits loaded so far. */
export type GraphHeads = Pick<
  CommitGraph,
  "version" | "head" | "headBranch" | "trunk" | "total"
> & { refs: GraphRef[] };

export interface TopologySlice {
  /** The history in display order, as far as it is loaded. */
  graphCommits: CommitSummary[];
  /** Null until the first page is there. */
  graphHeads: GraphHeads | null;
  graphScope: GraphScope;
  topologySelectedCommit: string | null;
  topologyIsLoading: boolean;
  topologyError: string | null;
  /** The last page could not be loaded: wait for the user to ask again. */
  topologyMoreFailed: boolean;

  /** Load the history, or bring what is loaded of it up to date. */
  loadGraph: (scope?: GraphScope) => Promise<void>;
  loadMore: () => Promise<void>;
  selectCommit: (oid: string | null) => void;
  resetTopology: () => void;
}

const EMPTY = {
  graphCommits: [],
  graphHeads: null,
  graphScope: "all",
  topologySelectedCommit: null,
  topologyIsLoading: false,
  topologyError: null,
  topologyMoreFailed: false,
} satisfies Partial<TopologySlice>;

export const createTopologySlice: StateCreator<
  GitOpsStore,
  GitOpsMiddleware,
  [],
  TopologySlice
> = (set, get) => {
  const fetchGraph = async (scope: GraphScope) => {
    // `topologyError` replaces the whole graph: only for want of a better one.
    const fail = (message: string) => {
      const hasGraph = get().graphHeads !== null && get().graphScope === scope;
      set({
        topologyError: hasGraph ? null : message,
        topologyIsLoading: false,
      });
      if (hasGraph) toast.error(`Could not refresh the graph: ${message}`);
    };
    // A fresh full load supersedes any in-flight load (including loadMore).
    const myToken = ++topologyLoadToken;
    const before = get();
    const isSameRepository = trackRepository(get);
    const isStale = () => myToken !== topologyLoadToken || !isSameRepository();
    const isSameScope = before.graphScope === scope;
    set(
      { topologyIsLoading: true, topologyError: null },
      undefined,
      "gitOps:topology/load",
    );
    try {
      // A reload keeps every page the user already asked for.
      const wanted = isSameScope ? before.graphCommits.length : 0;
      let commits: CommitSummary[] = [];
      let heads: GraphHeads | null = null;
      do {
        const limit = Math.min(
          Math.max(wanted - commits.length, FIRST_PAGE),
          // The first page tells whether anything changed at all.
          heads ? MAX_PAGE : FIRST_PAGE,
        );
        const result = await commands.getCommitGraph(
          limit,
          commits.length,
          scope,
        );
        // Discard if a reset (repo switch/close) or another load ran while
        // this request was pending, to avoid repopulating stale data.
        if (isStale()) return;
        if (result.status === "error") {
          fail(getErrorMessage(result.error));
          return;
        }
        const { commits: page, ...rest } = result.data;
        if (!heads) {
          if (isSameScope && before.graphHeads?.version === rest.version) {
            set({ topologyIsLoading: false, topologyMoreFailed: false });
            return;
          }
          heads = rest;
        } else if (rest.version !== heads.version) {
          // A ref moved between two pages: they do not belong together.
          heads = null;
          commits = [];
          continue;
        }
        commits = commits.concat(page);
        if (page.length === 0) break;
      } while (
        !heads ||
        (commits.length < wanted && commits.length < heads.total)
      );
      set(
        {
          graphCommits: commits,
          graphHeads: heads,
          graphScope: scope,
          topologyIsLoading: false,
          topologyMoreFailed: false,
        },
        undefined,
        "gitOps:topology/loadOk",
      );
    } catch (e) {
      if (isStale()) return;
      fail(String(e));
    }
  };

  return {
    ...EMPTY,

    loadGraph: (scope = get().graphScope) => {
      if (
        running?.token === topologyLoadToken &&
        running.scope === scope &&
        running.isSameRepository()
      ) {
        running.again = true;
        return running.done;
      }
      const load = {
        token: topologyLoadToken + 1,
        scope,
        isSameRepository: trackRepository(get),
        again: false,
        done: Promise.resolve(),
      };
      running = load;
      load.done = fetchGraph(scope).then(() => {
        if (running !== load) return;
        running = null;
        if (load.again && load.token === topologyLoadToken)
          return get().loadGraph(scope);
      });
      return load.done;
    },

    loadMore: async () => {
      const { graphCommits, graphHeads, graphScope, topologyIsLoading } = get();
      if (topologyIsLoading || !graphHeads) return;
      if (graphCommits.length >= graphHeads.total) return;

      // Capture the current token; a concurrent loadGraph/resetTopology will bump
      // it and invalidate the page we are about to fetch at this offset.
      const myToken = ++topologyLoadToken;
      const isSameRepository = trackRepository(get);
      const isStale = () =>
        myToken !== topologyLoadToken || !isSameRepository();
      set({ topologyIsLoading: true }, undefined, "gitOps:topology/loadMore");
      let failure: string;
      try {
        // Twice as much each time: the end of a long history is a few pages away.
        const result = await commands.getCommitGraph(
          Math.min(Math.max(graphCommits.length, FIRST_PAGE), MAX_PAGE),
          graphCommits.length,
          graphScope,
        );
        // If a full reload/reset happened while we were awaiting, this page was
        // fetched against a now-stale offset/base; discard it to avoid
        // duplicated/misaligned commits.
        if (isStale()) return;
        if (result.status === "ok") {
          if (result.data.version !== graphHeads.version) {
            await get().loadGraph();
            return;
          }
          set(
            {
              graphCommits: graphCommits.concat(result.data.commits),
              topologyIsLoading: false,
              topologyMoreFailed: false,
            },
            undefined,
            "gitOps:topology/loadMoreOk",
          );
          return;
        }
        failure = getErrorMessage(result.error);
      } catch (e) {
        failure = String(e);
      }
      if (isStale()) return;
      // Keep the commits on screen: `topologyError` replaces the whole graph.
      set({ topologyIsLoading: false, topologyMoreFailed: true });
      toast.error(`Could not load more commits: ${failure}`);
    },

    selectCommit: (oid) =>
      set(
        { topologySelectedCommit: oid },
        undefined,
        "gitOps:topology/selectCommit",
      ),

    resetTopology: () => {
      // Invalidate any in-flight load so its result can't repopulate the graph
      // after a repo-switch/close reset.
      topologyLoadToken++;
      set(EMPTY, undefined, "gitOps:topology/reset");
    },
  };
};

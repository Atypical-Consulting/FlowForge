import { createBladeStore } from "@/framework/stores/createBladeStore";
import type {
  ChangelogCommit,
  ChangelogOutput,
  CommitGroup,
} from "../../../../bindings";
import { commands } from "../../../../bindings";

interface ChangelogState {
  // Options
  fromRef: string;
  toRef: string;
  version: string;

  // Output
  changelog: ChangelogOutput | null;
  isGenerating: boolean;
  /** The generation in progress; one that a reset forgot must not land. */
  request: object | null;
  error: string | null;

  // Actions
  setFromRef: (ref: string) => void;
  setToRef: (ref: string) => void;
  setVersion: (version: string) => void;

  generate: () => Promise<void>;
  reset: () => void;
}

export const useChangelogStore = createBladeStore<ChangelogState>(
  "changelog",
  (set, get) => ({
    // Initial state
    fromRef: "",
    toRef: "HEAD",
    version: "",
    changelog: null,
    isGenerating: false,
    request: null,
    error: null,

    // Setters
    setFromRef: (ref) => set({ fromRef: ref }),
    setToRef: (ref) => set({ toRef: ref }),
    setVersion: (version) => set({ version }),

    generate: async () => {
      const { fromRef, toRef, version } = get();
      const request = {};
      set({ isGenerating: true, error: null, request });

      try {
        const result = await commands.generateChangelogCmd(
          fromRef || null,
          toRef || null,
          version || null,
        );

        if (get().request !== request) return;
        if (result.status === "ok") {
          set({ changelog: result.data, isGenerating: false });
        } else {
          const errorMessage =
            "message" in result.error
              ? String(result.error.message)
              : result.error.type;
          set({ error: errorMessage, isGenerating: false });
        }
      } catch (e) {
        if (get().request !== request) return;
        set({ error: String(e), isGenerating: false });
      }
    },

    reset: () =>
      set({
        fromRef: "",
        toRef: "HEAD",
        version: "",
        changelog: null,
        isGenerating: false,
        request: null,
        error: null,
      }),
  }),
);

export type { ChangelogCommit, ChangelogOutput, CommitGroup };

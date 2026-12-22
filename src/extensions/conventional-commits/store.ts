import { createBladeStore } from "@/framework/stores/createBladeStore";
import type {
  CommitType,
  ScopeSuggestion,
  TypeSuggestion,
  ValidationResult,
} from "../../bindings";
import { commands } from "../../bindings";
import { useGitOpsStore } from "../../core/stores/domain/git-ops";
import { trackRepository } from "../../core/stores/domain/git-ops/trackRepository";
import {
  buildCommitMessage as buildMessage,
  type ConventionalMessageParts,
} from "./lib/conventional-utils";

/**
 * Valid conventional commit types.
 */
export const COMMIT_TYPES: CommitType[] = [
  "feat",
  "fix",
  "docs",
  "style",
  "refactor",
  "perf",
  "test",
  "chore",
  "ci",
  "build",
  "revert",
];

/**
 * Display labels for commit types.
 */
export const COMMIT_TYPE_LABELS: Record<CommitType, string> = {
  feat: "Feature",
  fix: "Bug Fix",
  docs: "Documentation",
  style: "Style",
  refactor: "Refactor",
  perf: "Performance",
  test: "Test",
  chore: "Chore",
  ci: "CI",
  build: "Build",
  revert: "Revert",
};

/**
 * Template for pre-filling the conventional commit form.
 */
export interface CommitTemplate {
  id: string;
  label: string;
  description: string;
  icon?: string;
  fields: {
    commitType: CommitType;
    scope?: string;
    description: string;
    body?: string;
    isBreaking?: boolean;
    breakingDescription?: string;
  };
}

interface ConventionalState {
  // Form state
  commitType: CommitType | "";
  scope: string;
  description: string;
  body: string;
  isBreaking: boolean;
  breakingDescription: string;

  // Blade state
  isAmend: boolean;
  /** What ticking amend put aside; `head` is the commit being amended. */
  replacedByAmend: {
    draft: ConventionalMessageParts;
    prefilled: ConventionalMessageParts;
    head: string | null;
  } | null;
  pushAfterCommit: boolean;
  activeTemplate: CommitTemplate | null;
  scopeFrequencies: ScopeSuggestion[];

  // Suggestions
  typeSuggestion: TypeSuggestion | null;
  scopeSuggestions: ScopeSuggestion[];
  inferredScope: string | null;

  // Validation
  validation: ValidationResult | null;
  isValidating: boolean;

  // Actions
  setCommitType: (type: CommitType | "") => void;
  setScope: (scope: string) => void;
  setDescription: (desc: string) => void;
  setBody: (body: string) => void;
  setIsBreaking: (breaking: boolean) => void;
  setBreakingDescription: (desc: string) => void;

  // Blade actions
  setIsAmend: (amend: boolean) => void;
  setPushAfterCommit: (push: boolean) => void;
  setActiveTemplate: (template: CommitTemplate | null) => void;
  applyTemplate: (template: CommitTemplate) => void;
  fetchScopeFrequencies: () => Promise<void>;

  // Async actions
  fetchTypeSuggestion: () => Promise<void>;
  fetchScopeSuggestions: () => Promise<void>;
  fetchInferredScope: () => Promise<void>;
  validateMessage: (message: string) => Promise<void>;

  // Utilities
  buildCommitMessage: () => string;
  reset: () => void;
}

/**
 * Suggestions may only fill in a form nobody wrote in: they arrive late, and
 * again each time the form is shown, over a scope removed on purpose or the
 * message of the commit being amended.
 */
const isUntouched = (s: ConventionalState) => !s.description && !s.isAmend;

export const useConventionalStore = createBladeStore<ConventionalState>(
  "conventional-commit",
  (set, get) => ({
    // Initial state
    commitType: "",
    scope: "",
    description: "",
    body: "",
    isBreaking: false,
    breakingDescription: "",
    isAmend: false,
    replacedByAmend: null,
    pushAfterCommit: false,
    activeTemplate: null,
    scopeFrequencies: [],
    typeSuggestion: null,
    scopeSuggestions: [],
    inferredScope: null,
    validation: null,
    isValidating: false,

    // Setters
    setCommitType: (type) => set({ commitType: type }),
    setScope: (scope) => set({ scope }),
    setDescription: (desc) => set({ description: desc }),
    setBody: (body) => set({ body }),
    setIsBreaking: (breaking) => set({ isBreaking: breaking }),
    setBreakingDescription: (desc) => set({ breakingDescription: desc }),

    // Blade setters
    setIsAmend: (amend) => set({ isAmend: amend }),
    setPushAfterCommit: (push) => set({ pushAfterCommit: push }),
    setActiveTemplate: (template) => set({ activeTemplate: template }),
    applyTemplate: (template) =>
      set({
        commitType: template.fields.commitType,
        scope: template.fields.scope || "",
        description: template.fields.description,
        body: template.fields.body || "",
        isBreaking: template.fields.isBreaking || false,
        breakingDescription: template.fields.breakingDescription || "",
        activeTemplate: template,
      }),
    fetchScopeFrequencies: async () => {
      const isSameRepository = trackRepository(useGitOpsStore.getState);
      try {
        const result = await commands.getScopeSuggestions(50);
        if (result.status === "ok" && isSameRepository()) {
          set({ scopeFrequencies: result.data });
        }
      } catch (e) {
        console.error("Failed to fetch scope frequencies:", e);
      }
    },

    // Async actions
    fetchTypeSuggestion: async () => {
      const isSameRepository = trackRepository(useGitOpsStore.getState);
      try {
        const result = await commands.suggestCommitType();
        if (result.status === "ok" && isSameRepository()) {
          const suggestion = result.data;
          set({ typeSuggestion: suggestion });
          if (
            suggestion.confidence === "high" &&
            !get().commitType &&
            isUntouched(get())
          ) {
            set({ commitType: suggestion.suggestedType });
          }
        }
      } catch (e) {
        console.error("Failed to fetch type suggestion:", e);
      }
    },

    fetchScopeSuggestions: async () => {
      const isSameRepository = trackRepository(useGitOpsStore.getState);
      try {
        const result = await commands.getScopeSuggestions(20);
        if (result.status === "ok" && isSameRepository()) {
          set({ scopeSuggestions: result.data });
        }
      } catch (e) {
        console.error("Failed to fetch scope suggestions:", e);
      }
    },

    fetchInferredScope: async () => {
      const isSameRepository = trackRepository(useGitOpsStore.getState);
      try {
        const result = await commands.inferScopeFromStaged();
        if (result.status === "ok" && isSameRepository()) {
          const scope = result.data;
          set({ inferredScope: scope });
          if (scope && !get().scope && isUntouched(get())) {
            set({ scope });
          }
        }
      } catch (e) {
        console.error("Failed to infer scope:", e);
      }
    },

    validateMessage: async (message) => {
      set({ isValidating: true });
      try {
        const result = await commands.validateConventionalCommit(message);
        // The form may hold another message by now, or none.
        if (get().buildCommitMessage() === message) set({ validation: result });
        set({ isValidating: false });
      } catch (e) {
        console.error("Validation failed:", e);
        set({ isValidating: false });
      }
    },

    buildCommitMessage: () => {
      const {
        commitType,
        scope,
        description,
        body,
        isBreaking,
        breakingDescription,
      } = get();
      return buildMessage({
        commitType,
        scope,
        description,
        body,
        isBreaking,
        breakingDescription,
      });
    },

    reset: () =>
      set({
        commitType: "",
        scope: "",
        description: "",
        body: "",
        isBreaking: false,
        breakingDescription: "",
        isAmend: false,
        replacedByAmend: null,
        activeTemplate: null,
        typeSuggestion: null,
        inferredScope: null,
        validation: null,
        isValidating: false,
      }),
  }),
);

export type { CommitType, ScopeSuggestion, TypeSuggestion, ValidationResult };

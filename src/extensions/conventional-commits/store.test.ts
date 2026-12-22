import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  validateConventionalCommit: vi.fn(),
  getScopeSuggestions: vi.fn(),
}));
vi.mock("../../bindings", () => ({ commands: mocks }));

import { useGitOpsStore } from "../../core/stores/domain/git-ops";
import { useConventionalStore } from "./store";

const store = useConventionalStore;
beforeEach(() => store.setState(store.getInitialState(), true));

it("does not judge a message by the verdict on an earlier one", async () => {
  let answer = (_: unknown) => {};
  mocks.validateConventionalCommit.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  store.setState({ commitType: "feat", description: "short" });
  const earlier = store.getState().validateMessage("feat: short");

  const tooLong = { isValid: false, errors: [], warnings: [] };
  mocks.validateConventionalCommit.mockResolvedValueOnce(tooLong);
  store.setState({ description: "too long" });
  await store.getState().validateMessage("feat: too long");
  answer({ isValid: true, errors: [], warnings: [] });
  await earlier;

  expect(store.getState().validation).toEqual(tooLong);
  expect(store.getState().isValidating).toBe(false);
});

it("drops the scopes of a repository left meanwhile", async () => {
  useGitOpsStore.setState({ repoStatus: { repoPath: "/a" } as never });
  mocks.getScopeSuggestions.mockImplementation(async () => {
    useGitOpsStore.setState({ repoStatus: { repoPath: "/b" } as never });
    return { status: "ok", data: [{ scope: "from-a", usageCount: 1 }] };
  });

  await store.getState().fetchScopeSuggestions();

  expect(store.getState().scopeSuggestions).toEqual([]);
});

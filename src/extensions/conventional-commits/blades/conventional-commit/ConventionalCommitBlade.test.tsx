import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ok = (data: unknown) => ({ status: "ok", data });
const mocks = vi.hoisted(() => ({
  goBack: vi.fn(),
  createCommit: vi.fn(),
  getLastCommitMessage: vi.fn(),
  getStagingStatus: vi.fn(),
  getScopeSuggestions: vi.fn(),
  suggestCommitType: vi.fn(),
  inferScopeFromStaged: vi.fn(),
  validateConventionalCommit: vi.fn(),
}));
vi.mock("../../../../bindings", () => ({ commands: mocks }));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("../../../../core/hooks/useBladeNavigation", () => ({
  useBladeNavigation: () => ({ goBack: mocks.goBack }),
}));

import { useToastStore } from "@/framework/stores/toast";
import { useGitOpsStore } from "../../../../core/stores/domain/git-ops";
import { useConventionalStore } from "../../store";
import { ConventionalCommitBlade } from "./ConventionalCommitBlade";

const amendBox = () =>
  screen.getByRole("checkbox", { name: /Amend last commit/ });
const description = () =>
  screen.getByPlaceholderText("A brief description of the change");

describe("ConventionalCommitBlade", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useConventionalStore.getState().reset();
    mocks.getLastCommitMessage.mockResolvedValue(
      ok({ fullMessage: "fix(api): last commit" }),
    );
    mocks.getStagingStatus.mockResolvedValue(
      ok({ staged: [{ path: "a.txt" }], unstaged: [], untracked: [] }),
    );
    mocks.getScopeSuggestions.mockResolvedValue(ok([]));
    mocks.suggestCommitType.mockResolvedValue(ok({ confidence: "low" }));
    mocks.inferScopeFromStaged.mockResolvedValue(ok(null));
    mocks.validateConventionalCommit.mockResolvedValue({
      isValid: true,
      errors: [],
      warnings: [],
    });
  });
  const renderBlade = () =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ConventionalCommitBlade />
      </QueryClientProvider>,
    );

  it("gives the draft back when amend is unticked", async () => {
    useConventionalStore.setState({
      commitType: "feat",
      description: "my draft",
      body: "my body",
    });
    renderBlade();
    fireEvent.click(amendBox());
    await waitFor(() => expect(description()).toHaveValue("last commit"));
    fireEvent.click(amendBox());

    expect(useConventionalStore.getState()).toMatchObject({
      commitType: "feat",
      scope: "",
      description: "my draft",
      body: "my body",
    });
  });

  it("keeps the draft when amend is unticked before the last commit is read", async () => {
    let answer = () => {};
    mocks.getLastCommitMessage.mockReturnValue(
      new Promise((resolve) => {
        answer = () => resolve(ok({ fullMessage: "fix(api): last commit" }));
      }),
    );
    useConventionalStore.setState({ commitType: "feat", description: "mine" });
    renderBlade();
    fireEvent.click(amendBox());
    fireEvent.click(amendBox());
    await act(async () => answer());

    expect(amendBox()).not.toBeChecked();
    expect(description()).toHaveValue("mine");
  });

  it("says why the last commit cannot be amended", async () => {
    mocks.getLastCommitMessage.mockResolvedValue({
      status: "error",
      error: { type: "OperationFailed", message: "no commit yet" },
    });
    renderBlade();
    fireEvent.click(amendBox());
    await waitFor(() => expect(amendBox()).not.toBeChecked());
    expect(useToastStore.getState().toasts.at(-1)?.message).toBe(
      "Cannot amend the last commit: no commit yet",
    );
  });

  it("stops amending when the branch changes, even while the form is closed", async () => {
    const onBranch = (branchName: string) =>
      useGitOpsStore.setState({
        repoStatus: { repoPath: "/a", branchName } as never,
      });
    onBranch("main");
    useConventionalStore.setState({ commitType: "feat", description: "mine" });
    const { unmount } = renderBlade();
    fireEvent.click(amendBox());
    await waitFor(() => expect(description()).toHaveValue("last commit"));
    unmount();
    onBranch("side");
    renderBlade();

    await waitFor(() => expect(amendBox()).not.toBeChecked());
    expect(description()).toHaveValue("mine");
  });

  it("does not bring back a scope removed from a message in progress", async () => {
    mocks.inferScopeFromStaged.mockResolvedValue(ok("api"));
    useConventionalStore.setState({ commitType: "feat", description: "x" });
    renderBlade();
    await screen.findByText("Inferred from files:", { exact: false });
    expect(useConventionalStore.getState().scope).toBe("");
  });

  it("names its fields after their labels", () => {
    useConventionalStore.setState({ commitType: "feat", isBreaking: true });
    renderBlade();
    for (const label of [
      "Scope (optional)",
      "Description *",
      "Body (optional)",
      "Describe the breaking change *",
    ])
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "feat" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  describe("when the commit takes a while", () => {
    let finish = () => {};
    const commit = async () => {
      mocks.createCommit.mockReturnValue(
        new Promise((resolve) => {
          finish = () => resolve(ok({}));
        }),
      );
      useConventionalStore.setState({ commitType: "feat", description: "x" });
      const blade = renderBlade();
      const button = screen.getByRole("button", { name: "Commit" });
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(button);
      await waitFor(() => expect(mocks.createCommit).toHaveBeenCalled());
      return blade;
    };

    it("keeps the next message typed meanwhile", async () => {
      await commit();
      fireEvent.change(description(), { target: { value: "next one" } });
      finish();
      await screen.findByRole("button", { name: "Commit" });
      expect(description()).toHaveValue("next one");
    });

    it("does not close another panel once its own is gone", async () => {
      const { unmount } = await commit();
      vi.useFakeTimers();
      unmount();
      finish();
      await vi.advanceTimersByTimeAsync(2000);
      vi.useRealTimers();
      expect(useConventionalStore.getState().description).toBe("");
      expect(mocks.goBack).not.toHaveBeenCalled();
    });
  });
});

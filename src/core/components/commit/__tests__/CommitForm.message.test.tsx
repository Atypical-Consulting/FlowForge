import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RepoStatus } from "../../../../bindings";

const mocks = vi.hoisted(() => ({
  createCommit: vi.fn(),
  getStagingStatus: vi.fn(),
  getLastCommitMessage: vi.fn(),
}));
vi.mock("../../../../bindings", () => ({ commands: mocks }));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("../../../../extensions", () => ({
  useExtensionHost: () => false,
}));
vi.mock("../../../hooks/useBladeNavigation", () => ({
  useBladeNavigation: () => ({ bladeStack: [], openBlade: vi.fn() }),
}));
vi.mock(
  "../../../../extensions/conventional-commits/components/ConventionalCommitForm",
  () => ({ ConventionalCommitForm: () => null }),
);

import { useConfirmStore } from "@/framework/stores/confirm";
import { useGitOpsStore } from "../../../stores/domain/git-ops";
import {
  createBranchInfo,
  createRepoStatus,
} from "../../../test-utils/mocks/tauri-commands";
import { CommitForm, drafts } from "../CommitForm";

const box = () => screen.getByPlaceholderText("Commit message...");
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const amendBox = () =>
  screen.getByRole("checkbox", { name: "Amend last commit" });

const renderForm = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CommitForm />
    </QueryClientProvider>,
  );

/** What the user typed is only ever cleared by the commit that used it. */
describe("CommitForm message", () => {
  beforeEach(() => {
    drafts.clear();
    vi.clearAllMocks();
    mocks.getStagingStatus.mockResolvedValue({
      status: "ok",
      data: { staged: [{ path: "a.txt" }], unstaged: [], untracked: [] },
    });
    mocks.getLastCommitMessage.mockResolvedValue({
      status: "ok",
      data: { fullMessage: "last commit" },
    });
    useGitOpsStore.setState({ repoStatus: createRepoStatus() });
    renderForm();
  });

  it("goes back to the message once committed from the button", async () => {
    mocks.createCommit.mockResolvedValue({ status: "ok", data: "abc" });
    type("first");
    const button = screen.getByRole("button", { name: "Commit" });
    await waitFor(() => expect(button).toBeEnabled());
    button.focus();
    fireEvent.click(button);
    await waitFor(() => expect(box()).toHaveValue(""));
    expect(box()).toHaveFocus();
  });

  it("keeps text typed while the commit was still running", async () => {
    let finish = (_: unknown) => {};
    mocks.createCommit.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    type("first");
    const button = screen.getByRole("button", { name: "Commit" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(mocks.createCommit).toHaveBeenCalled());

    type("second");
    await act(async () => finish({ status: "ok", data: {} }));

    expect(box()).toHaveValue("second");
  });

  it("drops the prepared merge message when the merge is aborted", async () => {
    act(() =>
      useGitOpsStore.setState({
        repoStatus: {
          ...createRepoStatus(),
          mergeInProgress: true,
          mergeMessage: "Merge branch 'x'",
        } as RepoStatus,
      }),
    );
    expect(box()).toHaveValue("Merge branch 'x'");

    act(() => useGitOpsStore.setState({ repoStatus: createRepoStatus() }));

    expect(box()).toHaveValue("");
  });

  it("gives the draft back when amend is unticked", async () => {
    type("my draft");
    fireEvent.click(amendBox());
    // "Replace commit message?" - keep the draft.
    await waitFor(() =>
      expect(useConfirmStore.getState().pending).not.toBeNull(),
    );
    await act(async () => useConfirmStore.getState().settle(false));
    await waitFor(() => expect(amendBox()).toBeChecked());
    fireEvent.click(amendBox());
    expect(box()).toHaveValue("my draft");

    fireEvent.click(amendBox());
    await waitFor(() =>
      expect(useConfirmStore.getState().pending).not.toBeNull(),
    );
    await act(async () => useConfirmStore.getState().settle(true));
    await waitFor(() => expect(box()).toHaveValue("last commit"));
    fireEvent.click(amendBox());
    expect(box()).toHaveValue("my draft");
  });

  it("leaves amend when another branch is checked out", async () => {
    // The last commit is not the one whose message was loaded any more.
    type("my draft");
    fireEvent.click(amendBox());
    await waitFor(() =>
      expect(useConfirmStore.getState().pending).not.toBeNull(),
    );
    await act(async () => useConfirmStore.getState().settle(true));
    await waitFor(() => expect(box()).toHaveValue("last commit"));

    act(() =>
      useGitOpsStore.setState({
        repoStatus: createRepoStatus({ branchName: "other" }),
      }),
    );
    expect(amendBox()).not.toBeChecked();
    expect(box()).toHaveValue("my draft");
  });
  it("leaves amend when a commit arrives from outside", async () => {
    const headAt = (lastCommitOid: string) =>
      act(() =>
        useGitOpsStore.setState({
          branchList: [createBranchInfo({ isHead: true, lastCommitOid })],
        }),
      );
    headAt("aaa");
    fireEvent.click(amendBox());
    await waitFor(() => expect(box()).toHaveValue("last commit"));
    expect(amendBox()).toBeChecked();

    headAt("bbb"); // `git commit` in a terminal
    expect(amendBox()).not.toBeChecked();
    expect(box()).toHaveValue("");
  });

  it("finds the draft of a repository back after visiting another", async () => {
    const visit = (repoPath: string) => {
      cleanup(); // the repository view is remounted for each repository
      useGitOpsStore.setState({ repoStatus: createRepoStatus({ repoPath }) });
      renderForm();
    };
    visit("/a");
    type("half-written");
    visit("/b");
    expect(box()).toHaveValue("");
    fireEvent.click(amendBox());
    await waitFor(() => expect(box()).toHaveValue("last commit"));
    visit("/a");
    expect(box()).toHaveValue("half-written");
    visit("/b"); // the amend text is not a draft
    expect(box()).toHaveValue("");
  });
});

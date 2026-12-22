import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ok = (data: unknown) => ({ status: "ok", data });
const mocks = vi.hoisted(() => ({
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
  useBladeNavigation: () => ({ goBack: vi.fn() }),
}));
vi.mock("../../../../core/hooks/useBladeFormGuard", () => {
  const guard = { markDirty: () => {}, markClean: () => {} };
  return { useBladeFormGuard: () => guard };
});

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
});

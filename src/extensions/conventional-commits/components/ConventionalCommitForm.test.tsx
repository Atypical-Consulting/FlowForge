import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const ok = (data: unknown) => ({ status: "ok", data });
const mocks = vi.hoisted(() => ({
  getScopeSuggestions: vi.fn(),
  suggestCommitType: vi.fn(),
  inferScopeFromStaged: vi.fn(),
  validateConventionalCommit: vi.fn(),
}));
vi.mock("../../../bindings", () => ({ commands: mocks }));

import { useConventionalStore } from "../store";
import { ConventionalCommitForm } from "./ConventionalCommitForm";

const description = () =>
  screen.getByPlaceholderText("A brief description of the change");

beforeEach(() => {
  vi.clearAllMocks();
  useConventionalStore.getState().reset();
  mocks.getScopeSuggestions.mockResolvedValue(ok([]));
  mocks.suggestCommitType.mockResolvedValue(ok({ confidence: "low" }));
  mocks.inferScopeFromStaged.mockResolvedValue(ok(null));
  mocks.validateConventionalCommit.mockResolvedValue({
    isValid: true,
    errors: [],
    warnings: [],
  });
});

it("keeps the message when the commit fails and clears it when it succeeds", async () => {
  useConventionalStore.setState({ commitType: "feat", description: "mine" });
  const onCommit = vi.fn().mockResolvedValue(false);
  render(<ConventionalCommitForm onCommit={onCommit} />);
  const button = screen.getByRole("button", { name: "Commit" });
  await waitFor(() => expect(button).toBeEnabled());

  await act(async () => fireEvent.click(button));
  expect(onCommit).toHaveBeenCalledWith("feat: mine");
  expect(description()).toHaveValue("mine");

  onCommit.mockResolvedValue(true);
  await act(async () => fireEvent.click(button));
  expect(description()).toHaveValue("");
});

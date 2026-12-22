import { act, fireEvent, render, screen } from "@testing-library/react";
import { useGitOpsStore } from "@/core/stores/domain/git-ops";
import { StashDialog } from "../StashDialog";

const mockCommands = vi.hoisted(() => ({ stashSave: vi.fn() }));
vi.mock("../../../../bindings", () => ({ commands: mockCommands }));

it("shows only its own error, not one left by an earlier stash action", async () => {
  useGitOpsStore.setState({ stashError: "1 conflict prevents checkout" });
  render(<StashDialog onClose={vi.fn()} />);
  expect(screen.queryByText(/prevents checkout/)).not.toBeInTheDocument();

  mockCommands.stashSave.mockResolvedValue({
    status: "error",
    error: { type: "NothingToStash" },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Stash" }));
  });
  expect(screen.getByRole("alert")).toHaveTextContent(
    "There are no local changes to stash",
  );
});

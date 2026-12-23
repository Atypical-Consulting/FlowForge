import { act, fireEvent, render, screen } from "@testing-library/react";
import { err, ok } from "../../../core/test-utils/mocks/tauri-commands";
import { InsightsDashboardBlade } from "../blades/InsightsDashboardBlade";
import { useInsightsStore } from "../insightsStore";

const mockCommands = vi.hoisted(() => ({
  getRepoInsights: vi.fn(),
  getBranchHealth: vi.fn(),
}));
vi.mock("../../../bindings", () => ({ commands: mockCommands }));

it("lets the user try again after a failed load", async () => {
  mockCommands.getBranchHealth.mockResolvedValue(ok([]));
  mockCommands.getRepoInsights.mockResolvedValueOnce(
    err({ type: "Internal", message: "object not found" }),
  );
  await act(async () => {
    render(<InsightsDashboardBlade />);
  });
  expect(screen.getByRole("alert")).toHaveTextContent("object not found");

  mockCommands.getRepoInsights.mockResolvedValue(
    ok({
      dailyCommits: [],
      contributors: [],
      totalCommits: 42,
      activeBranches: 1,
      contributorCount: 0,
      firstCommitMs: 0,
    }),
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByText("42")).toBeInTheDocument();
});

it("does not say that there are no branches before they are read", async () => {
  useInsightsStore.getState().reset();
  mockCommands.getBranchHealth.mockReturnValue(new Promise(() => {}));
  mockCommands.getRepoInsights.mockResolvedValue(
    ok({
      dailyCommits: [],
      contributors: [],
      totalCommits: 42,
      activeBranches: 1,
      contributorCount: 0,
      firstCommitMs: 0,
    }),
  );
  await act(async () => {
    render(<InsightsDashboardBlade />);
  });
  expect(screen.getByText("42")).toBeInTheDocument();
  expect(screen.queryByText("No branches found")).not.toBeInTheDocument();
  expect(screen.getByTestId("stat-card-active-branches")).toHaveTextContent(
    "\u2014",
  );
});

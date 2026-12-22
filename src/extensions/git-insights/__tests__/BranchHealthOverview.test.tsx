import { act, fireEvent, render, screen } from "@testing-library/react";
import { useToastStore } from "@/framework/stores/toast";
import { err, ok } from "../../../core/test-utils/mocks/tauri-commands";
import { BranchHealthOverview } from "../components/BranchHealthOverview";
import type { BranchHealthInfo } from "../types";

const mockCommands = vi.hoisted(() => ({
  deleteBranch: vi.fn(),
  getBranchHealth: vi.fn(),
}));
vi.mock("../../../bindings", () => ({ commands: mockCommands }));

const branch = {
  name: "topic",
  lastCommitTimestampMs: Date.now(),
  isHead: false,
  isRemote: false,
  isMerged: false,
  isStale: false,
  ahead: 0,
  behind: 0,
} as BranchHealthInfo;

async function click(el: HTMLElement) {
  await act(async () => {
    fireEvent.click(el);
  });
}

it("explains why a branch was not deleted", async () => {
  mockCommands.getBranchHealth.mockResolvedValue(ok([]));
  mockCommands.deleteBranch.mockResolvedValue(
    err({ type: "BranchNotMerged", message: "topic" }),
  );
  render(<BranchHealthOverview branches={[branch]} />);
  await click(screen.getByTitle("Delete branch"));
  expect(useToastStore.getState().toasts.at(-1)?.message).toBe(
    "Delete failed: Branch 'topic' is not fully merged",
  );
});

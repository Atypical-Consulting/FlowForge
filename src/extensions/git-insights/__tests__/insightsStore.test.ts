import { resetAllStores } from "@/framework/stores/registry";
import { ok } from "../../../core/test-utils/mocks/tauri-commands";
import { useInsightsStore } from "../insightsStore";

const mockCommands = vi.hoisted(() => ({
  getRepoInsights: vi.fn(),
  getBranchHealth: vi.fn(),
}));
vi.mock("../../../bindings", () => ({ commands: mockCommands }));

const store = () => useInsightsStore.getState();
const insights = (totalCommits: number) => ok({ totalCommits });

describe("insights store", () => {
  it("forgets the repository that was closed", () => {
    store().selectContributor("bob@x.org");
    resetAllStores(); // what closing or switching does
    expect(store().selectedContributor).toBeNull();
  });
});

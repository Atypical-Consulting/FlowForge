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

  it("shows the range that is selected, whatever answers last", async () => {
    let answer7!: (v: unknown) => void;
    mockCommands.getRepoInsights.mockImplementation((days: number) =>
      days === 7
        ? new Promise((resolve) => {
            answer7 = resolve;
          })
        : Promise.resolve(insights(days)),
    );
    store().setTimeRange(7);
    store().setTimeRange(90);
    await vi.waitFor(() => expect(store().insights?.totalCommits).toBe(90));
    answer7(insights(7));
    await Promise.resolve();
    await Promise.resolve();
    expect(store().insights?.totalCommits).toBe(90);
  });
});

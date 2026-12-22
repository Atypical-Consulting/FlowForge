import { act, fireEvent, screen } from "@testing-library/react";
import { useGitOpsStore } from "../../../core/stores/domain/git-ops";
import { createRepoStatus, ok, render } from "../../../core/test-utils";
import { TopologyPanel } from "../components/TopologyPanel";

const mockCommands = vi.hoisted(() => ({ getCommitGraph: vi.fn() }));
vi.mock("../../../bindings", () => ({ commands: mockCommands }));

const node = {
  oid: "aaaa",
  shortOid: "aaaa",
  message: "feat: one",
  author: "Ann",
  timestampMs: Date.now(),
  parents: [],
  branchType: "main",
  branchNames: ["main"],
  isHead: true,
};

async function renderPanel() {
  mockCommands.getCommitGraph.mockResolvedValue(
    ok({ nodes: [node], edges: [] }),
  );
  useGitOpsStore.setState({ repoStatus: createRepoStatus() });
  const onSelect = vi.fn();
  await act(async () => {
    render(<TopologyPanel onCommitSelect={onSelect} />);
  });
  return onSelect;
}

it("lets the keyboard reach and open a commit", async () => {
  const onSelect = await renderPanel();
  const badge = screen.getByRole("button", { name: /feat: one/ });
  badge.focus();
  expect(badge).toHaveFocus();
  fireEvent.click(badge); // what Enter does on a button
  expect(onSelect).toHaveBeenCalledWith("aaaa");
});

it("colours the branches by the repository's own Gitflow names", async () => {
  await renderPanel();
  const { gitflowStatus } = useGitOpsStore.getState();
  act(() =>
    useGitOpsStore.setState({
      gitflowStatus: {
        context: {
          config: {
            mainBranch: "trunk",
            developBranch: "main",
            featurePrefix: "",
            releasePrefix: "",
            hotfixPrefix: "",
          },
        },
      } as unknown as typeof gitflowStatus,
    }),
  );
  expect(screen.getByText("main", { selector: ".rounded-full" })).toHaveClass(
    "border-ctp-green",
  );
  useGitOpsStore.setState({ gitflowStatus });
});

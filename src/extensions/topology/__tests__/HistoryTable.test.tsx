import {
  act,
  createCommitGraph,
  createCommitSummary,
  createRepoStatus,
  fireEvent,
  ok,
  render,
  screen,
} from "@/core/test-utils";
import { useGitOpsStore } from "../../../core/stores/domain/git-ops";
import { HistoryTable } from "../components/HistoryTable";
import { ROW_HEIGHT } from "../lib/columns";

const mockCommands = vi.hoisted(() => ({ getCommitGraph: vi.fn() }));
vi.mock("../../../bindings", () => ({ commands: mockCommands }));

const commits = Array.from({ length: 400 }, (_, i) =>
  createCommitSummary({ oid: `c${i}`, messageSubject: `commit ${i}` }),
);

it("is where it was once shown again, though the browser forgot", async () => {
  let height = 600;
  let resized = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(
    () => height,
  );
  vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(
    () => height,
  );
  mockCommands.getCommitGraph.mockResolvedValue(
    ok(createCommitGraph({ commits, total: 400, version: "1" })),
  );
  useGitOpsStore.setState({ repoStatus: createRepoStatus() });
  render(<HistoryTable />);
  const grid = await screen.findByRole("grid");
  const scroll = (top: number) => {
    grid.scrollTop = top;
    fireEvent.scroll(grid);
  };
  scroll(200 * ROW_HEIGHT);
  expect(screen.getByText("commit 205")).toBeInTheDocument();

  // Hidden, and a commit arrives
  height = 0;
  act(() => resized());
  scroll(0);
  act(() =>
    useGitOpsStore.setState({
      graphCommits: [createCommitSummary({ oid: "new" }), ...commits],
    }),
  );

  // Shown: the browser starts from the top, and says so first
  height = 600;
  scroll(0);
  act(() => resized());
  expect(grid.scrollTop).toBe(201 * ROW_HEIGHT);
  expect(screen.getByText("commit 205")).toBeInTheDocument();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("lets the age of a commit grow while the table stays open", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1000);
  const commit = createCommitSummary({ oid: "a", timestampMs: Date.now() });
  mockCommands.getCommitGraph.mockResolvedValue(
    ok(createCommitGraph({ commits: [commit], total: 1, version: "2" })),
  );
  useGitOpsStore.setState({ repoStatus: createRepoStatus() });
  render(<HistoryTable />);
  expect(await screen.findByText("just now")).toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(5 * 60_000));
  expect(screen.getByText("5m ago")).toBeInTheDocument();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("opens the commit that was pressed though the rows moved before the release", async () => {
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1000);
  mockCommands.getCommitGraph.mockResolvedValue(
    ok(createCommitGraph({ commits, total: 400, version: "3" })),
  );
  useGitOpsStore.setState({ repoStatus: createRepoStatus() });
  render(<HistoryTable />);
  const row = await screen.findByText("commit 3");

  fireEvent.mouseDown(row, { clientY: 100 });
  // The browser clicks what is common to the row pressed and the one released
  fireEvent.click(screen.getByRole("rowgroup"), { clientY: 101 });
  expect(row.closest("[role=row]")).toHaveAttribute("aria-selected", "true");

  // Another row, on purpose: a drag is not a click
  fireEvent.mouseDown(screen.getByText("commit 5"), { clientY: 100 });
  fireEvent.click(screen.getByRole("rowgroup"), { clientY: 160 });
  expect(row.closest("[role=row]")).toHaveAttribute("aria-selected", "true");

  // Out of view, the row is gone and cannot be pointed at
  const grid = screen.getByRole("grid");
  expect(grid).toHaveAttribute("aria-activedescendant", "commit-c3");
  grid.scrollTop = 200 * ROW_HEIGHT;
  fireEvent.scroll(grid);
  expect(grid).not.toHaveAttribute("aria-activedescendant");
  vi.restoreAllMocks();
});

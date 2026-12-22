import type { ReactNode } from "react";
import type { CommitSummary } from "../../../../bindings";
import {
  act,
  err,
  fireEvent,
  ok,
  render,
  screen,
} from "../../../../core/test-utils";
import { useInsightsStore } from "../../../git-insights/insightsStore";
import { CommitHistory } from "../CommitHistory";

const mockCommands = vi.hoisted(() => ({
  getCommitHistory: vi.fn(),
  searchCommits: vi.fn(),
}));
vi.mock("../../../../bindings", () => ({ commands: mockCommands }));

// jsdom has no layout, so the virtual list would render nothing.
vi.mock("react-virtuoso", () => ({
  Virtuoso: (props: {
    data: unknown[];
    itemContent: (i: number, item: unknown) => ReactNode;
    endReached: () => void;
  }) => (
    <div>
      {props.data.map((item, i) => props.itemContent(i, item))}
      <button type="button" onClick={props.endReached}>
        scroll to end
      </button>
    </div>
  ),
}));

function commit(i: number, overrides: Partial<CommitSummary> = {}) {
  return {
    oid: `oid${i}`,
    shortOid: `s${i}`,
    messageSubject: `commit ${i}`,
    authorName: "Ann",
    authorEmail: "ann@x.org",
    timestampMs: Date.now(),
    ...overrides,
  } as CommitSummary;
}

function historyOf(commits: CommitSummary[]) {
  mockCommands.getCommitHistory.mockImplementation(
    async (skip: number, limit: number) =>
      ok(commits.slice(skip, skip + limit)),
  );
}

async function renderHistory() {
  render(<CommitHistory onCommitSelect={() => {}} />);
  await act(async () => {});
}

const bob = { authorName: "Bob", authorEmail: "bob@x.org" };

beforeEach(() => {
  vi.clearAllMocks();
  useInsightsStore.getState().reset();
});

describe("CommitHistory", () => {
  it("keeps the commits on screen when the next page fails", async () => {
    historyOf(Array.from({ length: 80 }, (_, i) => commit(i)));
    await renderHistory();
    await screen.findByText("commit 1");
    mockCommands.getCommitHistory.mockResolvedValueOnce(
      err({ type: "Internal", message: "disk gone" }),
    );
    await act(async () => {
      fireEvent.click(screen.getByText("scroll to end"));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("disk gone");
    expect(screen.getByText("commit 1")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("commit 79")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("filters by the author that was picked", async () => {
    historyOf([commit(1), commit(2, bob)]);
    await renderHistory();
    await screen.findByText("commit 1");

    await act(async () => {
      fireEvent.change(screen.getByRole("combobox"), {
        target: { value: "Bob <bob@x.org>" },
      });
    });

    expect(screen.getByRole("combobox")).toHaveValue("Bob <bob@x.org>");
    expect(screen.queryByText("commit 1")).not.toBeInTheDocument();
    expect(screen.getByText("commit 2")).toBeInTheDocument();
  });

  it("starts from the insights contributor and lets the user clear it", async () => {
    useInsightsStore.getState().selectContributor("bob@x.org");
    historyOf([commit(1), commit(2, bob)]);
    await renderHistory();
    await screen.findByText("commit 2");
    const filter = screen.getByRole("combobox");
    expect(filter).toHaveValue("Bob <bob@x.org>");

    await act(async () => {
      fireEvent.change(filter, { target: { value: "" } });
    });
    expect(screen.getByText("commit 1")).toBeInTheDocument();
    expect(useInsightsStore.getState().selectedContributor).toBeNull();
  });

  it("looks for the author beyond the commits already loaded", async () => {
    // Bob wrote only the oldest of 170 commits: four pages back.
    historyOf([
      ...Array.from({ length: 169 }, (_, i) => commit(i)),
      commit(169, bob),
    ]);
    useInsightsStore.getState().selectContributor("bob@x.org");
    await renderHistory();

    expect(await screen.findByText("commit 169")).toBeInTheDocument();
  });

  it("still loads one page at a time while scrolling without a filter", async () => {
    historyOf(Array.from({ length: 170 }, (_, i) => commit(i)));
    await renderHistory();
    await screen.findByText("commit 49");
    expect(mockCommands.getCommitHistory).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.click(screen.getByText("scroll to end"));
    });
    await screen.findByText("commit 99");
    expect(mockCommands.getCommitHistory).toHaveBeenCalledTimes(2);
  });

  it("shows no negative age for a commit dated in the future", async () => {
    const future = new Date(2099, 0, 2).getTime();
    historyOf([commit(1, { timestampMs: future }), commit(2)]);
    await renderHistory();
    await screen.findByText("commit 1");
    expect(screen.queryByText(/-\d+m ago/)).not.toBeInTheDocument();
    expect(
      screen.getByText(new Date(future).toLocaleDateString()),
    ).toBeInTheDocument();
  });

  it("says why the history could not be loaded", async () => {
    mockCommands.getCommitHistory.mockResolvedValue(
      err({ type: "Internal", message: "object not found" }),
    );
    await renderHistory();
    expect(await screen.findByText(/object not found/)).toBeInTheDocument();
  });

  it("names the author filter and the clear button for screen readers", async () => {
    historyOf([commit(1), commit(2, bob)]);
    await renderHistory();
    await screen.findByText("commit 1");
    expect(screen.getByLabelText("Filter by author")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Search commits..."), {
      target: { value: "x" },
    });
    expect(screen.getByLabelText("Clear search")).toBeInTheDocument();
  });
});

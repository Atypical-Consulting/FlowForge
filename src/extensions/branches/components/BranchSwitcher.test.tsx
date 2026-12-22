import { useGitOpsStore } from "../../../core/stores/domain/git-ops";
import {
  act,
  createBranchInfo,
  createRepoStatus,
  fireEvent,
  ok,
  render,
  screen,
} from "../../../core/test-utils";

const mockCommands = vi.hoisted(() => ({
  checkoutBranch: vi.fn(),
  listBranches: vi.fn(),
  getBranchesAheadBehind: vi.fn(async () => ({ status: "ok", data: {} })),
  listAllBranches: vi.fn(),
  getRepositoryStatus: vi.fn(),
}));

vi.mock("../../../bindings", () => ({ commands: mockCommands }));

import { usePreferencesStore } from "../../../core/stores/domain/preferences";
import { BranchSwitcher } from "./BranchSwitcher";

describe("BranchSwitcher current branch indicator", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCommands.listAllBranches.mockResolvedValue(ok([]));
    // Status captured when the repository was opened
    useGitOpsStore.setState({
      repoStatus: createRepoStatus({ branchName: "develop" }),
    });
  });

  it("falls back to the repository status when no branch list is loaded", () => {
    render(<BranchSwitcher onSelectBranch={vi.fn()} />);
    expect(screen.getByLabelText("Branch: develop")).toBeInTheDocument();
  });

  it("shows the HEAD branch of the live branch list, not the status captured at open", () => {
    useGitOpsStore.setState({
      branchList: [
        createBranchInfo({ name: "develop", isHead: false }),
        createBranchInfo({ name: "feature/payments", isHead: true }),
      ],
    });

    render(<BranchSwitcher onSelectBranch={vi.fn()} />);
    expect(
      screen.getByLabelText("Branch: feature/payments"),
    ).toBeInTheDocument();
  });

  it("follows a checkout performed through the store", async () => {
    useGitOpsStore.setState({
      branchList: [
        createBranchInfo({ name: "develop", isHead: true }),
        createBranchInfo({ name: "main", isHead: false }),
      ],
    });
    mockCommands.checkoutBranch.mockResolvedValue(ok(null));
    mockCommands.listBranches.mockResolvedValue(
      ok([
        createBranchInfo({ name: "main", isHead: true }),
        createBranchInfo({ name: "develop", isHead: false }),
      ]),
    );
    mockCommands.getRepositoryStatus.mockResolvedValue(
      ok(createRepoStatus({ branchName: "main" })),
    );

    render(<BranchSwitcher onSelectBranch={vi.fn()} />);
    expect(screen.getByLabelText("Branch: develop")).toBeInTheDocument();

    await act(async () => {
      await useGitOpsStore.getState().checkoutBranch("main");
    });

    expect(screen.getByLabelText("Branch: main")).toBeInTheDocument();
    // The repository status itself was refreshed as well (header consumers)
    expect(useGitOpsStore.getState().repoStatus?.branchName).toBe("main");
  });
});

describe("BranchSwitcher keyboard use", () => {
  const branches = ["main", "alpha", "beta", "beta-2"].map((name) =>
    createBranchInfo({ name, isHead: name === "main" }),
  );

  async function open(list = branches) {
    const onSelect = vi.fn();
    mockCommands.listAllBranches.mockResolvedValue(ok(list));
    useGitOpsStore.setState({
      repoStatus: createRepoStatus({ branchName: "main" }),
      branchAllList: list,
    });
    await act(async () => {
      render(<BranchSwitcher onSelectBranch={onSelect} />);
    });
    // What the mod+B command does.
    await act(async () =>
      usePreferencesStore.setState({ navBranchDropdownOpen: true }),
    );
    return onSelect;
  }

  beforeEach(() => {
    usePreferencesStore.setState({ navBranchDropdownOpen: false });
  });

  it("puts the focus in the filter when it opens, and back when it closes", async () => {
    await open();
    const filter = screen.getByPlaceholderText("Filter branches...");
    expect(filter).toHaveFocus();

    fireEvent.keyDown(filter, { key: "Escape" });
    expect(screen.getByLabelText("Branch: main")).toHaveFocus();
  });

  it("keeps Escape from also reaching the global shortcuts", async () => {
    await open();
    const onDocument = vi.fn();
    document.addEventListener("keydown", onDocument);
    fireEvent.keyDown(screen.getByRole("switch"), { key: "Escape" });
    document.removeEventListener("keydown", onDocument);
    expect(onDocument).not.toHaveBeenCalled();
  });

  it("lets Enter pick the first match after typing a filter", async () => {
    const onSelect = await open();
    const filter = screen.getByPlaceholderText("Filter branches...");
    for (let i = 0; i < 4; i++) fireEvent.keyDown(filter, { key: "ArrowDown" });

    fireEvent.change(filter, { target: { value: "beta" } });
    fireEvent.keyDown(filter, { key: "Enter" });

    expect(onSelect).toHaveBeenCalledWith("beta", false);
  });

  it("leaves Enter to the focused button inside the dropdown", async () => {
    const onSelect = await open();
    const filter = screen.getByPlaceholderText("Filter branches...");
    fireEvent.keyDown(filter, { key: "ArrowDown" });

    // fireEvent returns false when the default action (the click) is prevented
    const toggle = screen.getByRole("switch");
    expect(fireEvent.keyDown(toggle, { key: "Enter" })).toBe(true);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("does not blame an empty filter when the repository has no branches", async () => {
    await open([]);
    expect(screen.queryByText(/No branches match/)).not.toBeInTheDocument();
    expect(screen.getByText("No branches yet")).toBeInTheDocument();
  });

  it("scrolls the highlighted branch into view", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    await open();
    const filter = screen.getByPlaceholderText("Filter branches...");
    fireEvent.keyDown(filter, { key: "ArrowDown" });
    fireEvent.keyDown(filter, { key: "ArrowDown" });
    expect(scrollIntoView.mock.contexts.at(-1)).toHaveTextContent("alpha");
  });
});

it("tells the search field which branch the arrow keys are on", async () => {
  const branches = [
    createBranchInfo({ name: "main", isHead: true }),
    createBranchInfo({ name: "topic", isHead: false }),
  ];
  mockCommands.listAllBranches.mockResolvedValue(ok(branches));
  usePreferencesStore.setState({ navBranchDropdownOpen: true });
  render(<BranchSwitcher onSelectBranch={vi.fn()} />);
  const topic = await screen.findByRole("option", { name: /topic/ });
  const search = screen.getByRole("combobox");

  fireEvent.keyDown(search, { key: "ArrowDown" });
  fireEvent.keyDown(search, { key: "ArrowDown" });

  expect(topic.id).not.toBe("");
  expect(search).toHaveAttribute("aria-activedescendant", topic.id);
  usePreferencesStore.setState({ navBranchDropdownOpen: false });
});

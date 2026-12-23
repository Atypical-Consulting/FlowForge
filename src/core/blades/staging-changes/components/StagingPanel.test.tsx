import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUIStore } from "../../../stores/domain/ui-state";
import {
  createFileChange,
  createStagingStatus,
} from "../../../test-utils/mocks/tauri-commands";
import {
  act,
  fireEvent,
  render,
  render as rtlRender,
  screen,
  waitFor,
} from "../../../test-utils/render";

const mockCommands = vi.hoisted(() => ({
  getStagingStatus: vi.fn(),
  stageFile: vi.fn().mockResolvedValue({ status: "ok", data: null }),
  unstageFile: vi.fn().mockResolvedValue({ status: "ok", data: null }),
  stageFiles: vi.fn().mockResolvedValue({ status: "ok", data: null }),
  unstageFiles: vi.fn().mockResolvedValue({ status: "ok", data: null }),
  stageAll: vi.fn().mockResolvedValue({ status: "ok", data: null }),
  unstageAll: vi.fn().mockResolvedValue({ status: "ok", data: null }),
}));

vi.mock("../../../../bindings", () => ({
  commands: mockCommands,
}));

import { StagingPanel } from "./StagingPanel";

const stagedFile = createFileChange({ path: "src/staged.ts", status: "added" });
const modifiedFile = createFileChange({
  path: "src/index.ts",
  status: "modified",
});
const deletedFile = createFileChange({
  path: "src/removed.ts",
  status: "deleted",
});
const renamedFile = createFileChange({
  path: "src/new-name.ts",
  status: { renamed: { old_path: "src/old-name.ts" } },
});
const untrackedFile = createFileChange({
  path: "src/untracked.ts",
  status: "untracked",
});

const status = createStagingStatus({
  staged: [stagedFile],
  unstaged: [modifiedFile, deletedFile, renamedFile],
  untracked: [untrackedFile],
});

describe.each(["tree", "flat"] as const)(
  "StagingPanel section actions (%s view)",
  (viewMode) => {
    beforeEach(() => {
      vi.clearAllMocks();
      // jsdom does not implement scrollIntoView (used by FileItem auto-scroll)
      Element.prototype.scrollIntoView = vi.fn();
      mockCommands.getStagingStatus.mockResolvedValue({
        status: "ok",
        data: status,
      });
      useUIStore.setState({
        stagingViewMode: viewMode,
        stagingSelectedFile: null,
        stagingSelectedSection: null,
      });
    });

    it("Changes → Stage all changed stages only tracked changes, never untracked files", async () => {
      render(<StagingPanel />);

      fireEvent.click(await screen.findByTitle("Stage all changed files"));

      await waitFor(() => expect(mockCommands.stageFiles).toHaveBeenCalled());
      expect(mockCommands.stageFiles).toHaveBeenCalledTimes(1);
      const paths = mockCommands.stageFiles.mock.calls[0][0] as string[];
      expect(paths).toEqual([
        "src/index.ts",
        "src/removed.ts",
        "src/new-name.ts",
        "src/old-name.ts",
      ]);
      expect(paths).not.toContain("src/untracked.ts");
      expect(paths).not.toContain("src/staged.ts");
      expect(mockCommands.stageAll).not.toHaveBeenCalled();
    });

    it("Untracked Files → Stage all untracked stages only untracked files", async () => {
      render(<StagingPanel />);

      fireEvent.click(await screen.findByTitle("Stage all untracked files"));

      await waitFor(() => expect(mockCommands.stageFiles).toHaveBeenCalled());
      expect(mockCommands.stageFiles).toHaveBeenCalledTimes(1);
      expect(mockCommands.stageFiles).toHaveBeenCalledWith([
        "src/untracked.ts",
      ]);
      expect(mockCommands.stageAll).not.toHaveBeenCalled();
    });

    it("Staged Changes → Unstage all unstages only staged files", async () => {
      render(<StagingPanel />);

      fireEvent.click(await screen.findByTitle("Unstage all files"));

      await waitFor(() => expect(mockCommands.unstageFiles).toHaveBeenCalled());
      expect(mockCommands.unstageFiles).toHaveBeenCalledTimes(1);
      expect(mockCommands.unstageFiles).toHaveBeenCalledWith(["src/staged.ts"]);
      expect(mockCommands.unstageAll).not.toHaveBeenCalled();
      expect(mockCommands.stageFiles).not.toHaveBeenCalled();
    });
  },
);

describe("StagingPanel lists", () => {
  const show = (data: ReturnType<typeof createStagingStatus>) =>
    mockCommands.getStagingStatus.mockResolvedValue({ status: "ok", data });
  const refresh = () => act(() => testQueryClient.invalidateQueries());

  let testQueryClient: QueryClient;
  const renderPanel = (viewMode: "tree" | "flat") => {
    Element.prototype.scrollIntoView = vi.fn();
    useUIStore.setState({
      stagingViewMode: viewMode,
      stagingFilter: "",
      stagingConflictsOnly: false,
    });
    testQueryClient = new QueryClient();
    rtlRender(
      <QueryClientProvider client={testQueryClient}>
        <StagingPanel />
      </QueryClientProvider>,
    );
  };

  it("says why the status could not be read", async () => {
    mockCommands.getStagingStatus.mockResolvedValue({
      status: "error",
      error: { type: "OperationFailed", message: "index is corrupt" },
    });
    renderPanel("tree");
    expect(await screen.findByText("index is corrupt")).toBeInTheDocument();
  });

  it("applies the filter to the flat list too", async () => {
    show(status);
    renderPanel("flat");
    await screen.findByText("src/index.ts");
    fireEvent.change(screen.getByPlaceholderText("Filter files..."), {
      target: { value: "removed" },
    });
    expect(screen.getByText("src/removed.ts")).toBeInTheDocument();
    expect(screen.queryByText("src/index.ts")).not.toBeInTheDocument();
  });

  it.each(["tree", "flat"] as const)(
    "stages only the listed files with a filter (%s view)",
    async (viewMode) => {
      show(status);
      renderPanel(viewMode);
      fireEvent.change(await screen.findByPlaceholderText("Filter files..."), {
        target: { value: "REMOVED" },
      });
      // "All" would be untrue: the button says so.
      expect(screen.queryByTitle(/^Stage all/)).toBeNull();
      fireEvent.click(screen.getByTitle("Stage listed files"));
      await waitFor(() =>
        expect(mockCommands.stageFiles).toHaveBeenLastCalledWith([
          "src/removed.ts",
        ]),
      );
    },
  );

  it("forgets ticked files that left the list", async () => {
    show(status);
    renderPanel("flat");
    fireEvent.click(await screen.findByLabelText("Select src/index.ts"));
    fireEvent.click(screen.getByLabelText("Select src/removed.ts"));
    show(createStagingStatus({ unstaged: [deletedFile, renamedFile] }));
    await refresh();

    fireEvent.click(await screen.findByText("Stage selected (1)"));
    await waitFor(() =>
      expect(mockCommands.stageFiles).toHaveBeenLastCalledWith([
        "src/removed.ts",
      ]),
    );
  });

  it("shows the files again once the last conflict is resolved", async () => {
    const conflict = createFileChange({ path: "c.ts", status: "conflicted" });
    show(createStagingStatus({ unstaged: [conflict, modifiedFile] }));
    renderPanel("flat");
    fireEvent.click(await screen.findByTitle("Show only conflicts"));
    expect(screen.queryByText("src/index.ts")).not.toBeInTheDocument();
    show(createStagingStatus({ staged: [modifiedFile] }));
    await refresh();
    expect(await screen.findByText("src/index.ts")).toBeInTheDocument();
  });

  it("unstages both sides of a rename, from its row and its folder", async () => {
    show(createStagingStatus({ staged: [renamedFile] }));
    renderPanel("tree");
    for (const name of [
      "Unstage src/new-name.ts",
      "Unstage all files in src",
    ]) {
      mockCommands.unstageFiles.mockClear();
      fireEvent.click(await screen.findByLabelText(name));
      await waitFor(() =>
        expect(mockCommands.unstageFiles).toHaveBeenCalledWith([
          "src/new-name.ts",
          "src/old-name.ts",
        ]),
      );
    }
  });

  it("shows a file replaced by a folder of the same name", async () => {
    show(
      createStagingStatus({
        staged: [
          createFileChange({ path: "docs", status: "deleted" }),
          createFileChange({ path: "docs/intro.md", status: "added" }),
        ],
      }),
    );
    renderPanel("tree");
    expect(await screen.findByText("intro.md")).toBeInTheDocument();
  });
});

it("comes back to the place in the list where it was", async () => {
  Element.prototype.scrollIntoView = vi.fn();
  mockCommands.getStagingStatus.mockResolvedValue({
    status: "ok",
    data: status,
  });
  useUIStore.setState({ stagingViewMode: "flat", stagingFileListScrollTop: 0 });
  const list = (container: HTMLElement) =>
    container.querySelector(".flex-1.overflow-y-auto") as HTMLElement;
  const first = render(<StagingPanel />);
  await screen.findByText("src/index.ts");
  list(first.container).scrollTop = 70;
  first.unmount();
  const second = render(<StagingPanel />);
  await screen.findByText("src/index.ts");
  expect(list(second.container).scrollTop).toBe(70);
});

it("gives the keyboard every row, and no button within a button", async () => {
  Element.prototype.scrollIntoView = vi.fn();
  mockCommands.getStagingStatus.mockResolvedValue({
    status: "ok",
    data: status,
  });
  useUIStore.setState({ stagingViewMode: "flat", stagingSelectedFile: null });
  const { container } = render(<StagingPanel />);
  const row = await screen.findByRole("button", { name: "src/index.ts" });
  fireEvent.click(row);
  expect(row).toHaveAttribute("aria-current", "true");
  expect(useUIStore.getState().stagingSelectedFile?.path).toBe("src/index.ts");
  expect(container.querySelector("button button")).toBeNull();
});

import { act, fireEvent, screen } from "@testing-library/react";
import { usePreferencesStore } from "../../../stores/domain/preferences";
import { useUIStore } from "../../../stores/domain/ui-state";
import { createFileChange } from "../../../test-utils/mocks/tauri-commands";
import { render } from "../../../test-utils/render";
import type { StagingEntry } from "../utils/listedFiles";

const mockOpenBlade = vi.hoisted(() => vi.fn());
vi.mock("../../../hooks/useBladeNavigation", () => ({
  useBladeNavigation: () => ({ openBlade: mockOpenBlade }),
}));

const mockCommands = vi.hoisted(() => ({
  getFileDiff: vi.fn(),
  getFileDiffHunks: vi.fn(async () => ({ status: "ok", data: [] })),
  stageFiles: vi.fn(async () => ({ status: "ok", data: null })),
}));
vi.mock("../../../../bindings", () => ({ commands: mockCommands }));

type Props = Record<string, unknown>;
const editors = vi.hoisted(() => ({
  diff: null as Record<string, unknown> | null,
  single: null as Record<string, unknown> | null,
}));
vi.mock("@monaco-editor/react", () => ({
  DiffEditor: (props: Props) => {
    editors.diff = props;
    return (
      <div data-testid="mock-diff-editor" data-theme={props.theme as string} />
    );
  },
  default: (props: Props) => {
    editors.single = props;
    return <div data-testid="mock-editor" />;
  },
  loader: {
    config: vi.fn(),
    init: vi.fn().mockResolvedValue({ editor: { defineTheme: vi.fn() } }),
  },
}));

import { StagingDiffPreview } from "./StagingDiffPreview";

const diffOf = (oldContent: string, newContent: string) => ({
  status: "ok",
  data: {
    path: "",
    oldContent,
    newContent,
    hunks: [],
    isBinary: false,
    language: "plaintext",
  },
});

function preview(path: string, overrides = {}, files: StagingEntry[] = []) {
  return (
    <StagingDiffPreview
      file={createFileChange({ path, ...overrides })}
      section="unstaged"
      files={files}
      onNavigate={vi.fn()}
      isExpanded={false}
      onToggleExpand={vi.fn()}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockCommands.getFileDiff.mockResolvedValue(diffOf("one\n", "one\ntwo\n"));
});

describe("conflicted files", () => {
  it("offers the resolver, with the raw diff, instead of staging", async () => {
    render(preview("README.md", { status: "conflicted" }));
    expect(await screen.findByTestId("mock-diff-editor")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stage file" })).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Open conflict resolver" }),
    );
    expect(mockOpenBlade).toHaveBeenCalledWith("conflict-resolution", {
      filePath: "README.md",
    });
  });

  it("does not offer it for a regular change", () => {
    render(preview("README.md"));
    expect(
      screen.queryByRole("button", { name: "Open conflict resolver" }),
    ).toBeNull();
  });
});

describe("single-sided files", () => {
  it("shows an untracked file in a single editor", async () => {
    // Monaco cannot represent an empty original: a DiffEditor would show a
    // phantom removed empty line ("1 —") above the added content.
    mockCommands.getFileDiff.mockResolvedValue(diffOf("", "tmp\n"));
    render(preview("notes.txt"));
    await screen.findByTestId("mock-editor");
    expect(screen.queryByTestId("mock-diff-editor")).toBeNull();
    // Exactly one line: the trailing newline is not a second empty line.
    expect(editors.single?.value).toBe("tmp");
    const options = editors.single?.options as Props;
    expect(options.readOnly).toBe(true);
    expect(options.lineDecorationsWidth as number).toBeGreaterThanOrEqual(16);
  });

  it("shows the old content of a deleted file", async () => {
    mockCommands.getFileDiff.mockResolvedValue(diffOf("gone\n", ""));
    render(preview("old.txt"));
    await screen.findByTestId("mock-editor");
    expect(editors.single?.value).toBe("gone");
  });
});

it("follows the theme of the app", async () => {
  act(() => usePreferencesStore.setState({ themeResolved: "mocha" }));
  render(preview("a.ts"));
  const editor = await screen.findByTestId("mock-diff-editor");
  expect(editor).toHaveAttribute("data-theme", "flowforge-dark");
  act(() => usePreferencesStore.setState({ themeResolved: "latte" }));
  expect(screen.getByTestId("mock-diff-editor")).toHaveAttribute(
    "data-theme",
    "flowforge-light",
  );
});

it("says so when the diff cannot be loaded", async () => {
  mockCommands.getFileDiff.mockResolvedValue({
    status: "error",
    error: { type: "OperationFailed", message: "unreadable" },
  });
  render(preview("broken.txt"));
  expect(await screen.findByText("Failed to load diff")).toBeInTheDocument();
  expect(screen.getByText("unreadable")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
});

it("opens a file that has a viewer in it", () => {
  render(preview("img/logo.png"));
  fireEvent.click(screen.getByRole("button", { name: "Open in Full View" }));
  expect(mockOpenBlade).toHaveBeenCalledWith(
    "viewer-image",
    { filePath: "img/logo.png" },
    "logo.png",
  );
  expect(mockCommands.getFileDiff).not.toHaveBeenCalled();
});

it("loads only the file one stops at, and stages the file on display", async () => {
  const { rerender } = render(preview("a.ts"));
  await screen.findByTestId("mock-diff-editor");
  rerender(preview("b.ts"));
  rerender(preview("c.ts"));
  // Until c.ts is there, the view is wholly about a.ts.
  fireEvent.click(screen.getByRole("button", { name: "Stage file" }));
  await vi.waitFor(() =>
    expect(mockCommands.stageFiles).toHaveBeenCalledWith(["a.ts"]),
  );
  expect(await screen.findByTitle("c.ts")).toBeInTheDocument();
  expect(mockCommands.getFileDiff).toHaveBeenCalledWith("c.ts", false, 3);
  expect(mockCommands.getFileDiff).not.toHaveBeenCalledWith("b.ts", false, 3);
});

it("comes back to a file where it was left", async () => {
  const codeEditor = (scrollTop: number) =>
    new Proxy(
      { setScrollTop: vi.fn(), getScrollTop: () => scrollTop },
      {
        get: (target, key) =>
          key in target
            ? target[key as keyof typeof target]
            : () => ({ dispose() {}, reset() {}, clear() {}, set() {} }),
      },
    );
  const mount = (editor: unknown) =>
    act(() =>
      (editors.diff as { onMount: (e: unknown) => void }).onMount({
        getModifiedEditor: () => editor,
        getOriginalEditor: () => null,
        onDidUpdateDiff: () => ({ dispose() {} }),
        getModel: () => null,
        setModel: () => {},
      }),
    );
  const { rerender } = render(preview("a.ts"));
  await screen.findByTestId("mock-diff-editor");
  mount(codeEditor(40));
  rerender(preview("b.ts"));
  await screen.findByTitle("b.ts");
  expect(useUIStore.getState().stagingScrollPositions["a.ts"]).toBe(40);

  rerender(preview("a.ts"));
  await screen.findByTitle("a.ts");
  await screen.findByTestId("mock-diff-editor");
  const again = codeEditor(0);
  mount(again);
  expect(again.setScrollTop).toHaveBeenCalledWith(40);
});

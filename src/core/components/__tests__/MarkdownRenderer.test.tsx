import { registerBlade } from "@/framework/layout/bladeRegistry";
import { getNavigationActor } from "@/framework/layout/navigation/context";
import { fireEvent, render, screen, waitFor } from "../../test-utils/render";

const mockCommands = vi.hoisted(() => ({
  listRepoFiles: vi.fn(),
  readRepoFile: vi.fn(),
}));

vi.mock("../../../bindings", () => ({ commands: mockCommands }));

import { MarkdownRenderer } from "../markdown/MarkdownRenderer";

const renderMarkdown = (content: string) =>
  render(<MarkdownRenderer content={content} currentFilePath="docs/a.md" />);

const topBlade = () =>
  getNavigationActor().getSnapshot().context.bladeStack.at(-1);

describe("MarkdownRenderer", () => {
  beforeAll(() => {
    registerBlade({
      type: "viewer-code",
      defaultTitle: "Code",
      component: () => null,
    });
  });

  beforeEach(() => {
    vi.clearAllMocks();
    getNavigationActor().send({ type: "RESET_STACK" });
    mockCommands.listRepoFiles.mockResolvedValue({
      status: "ok",
      data: [
        { name: "app.ts", path: "src/app.ts", isDir: false, size: 1 },
        { name: "lib", path: "src/lib", isDir: true, size: 0 },
      ],
    });
  });

  it("opens a link to a source file in its viewer and a folder in the browser", async () => {
    renderMarkdown("[file](../src/app.ts) [folder](../src/lib/)");

    fireEvent.click(screen.getByText("file"));
    await waitFor(() =>
      expect(topBlade()).toMatchObject({
        type: "viewer-code",
        props: { filePath: "src/app.ts" },
      }),
    );

    // The browser is a singleton: the one already open must be reused.
    getNavigationActor().send({ type: "RESET_STACK" });
    for (const [type, props] of [
      ["repo-browser", { path: "docs" }],
      ["viewer-markdown", { filePath: "docs/a.md" }],
    ] as const) {
      getNavigationActor().send({
        type: "PUSH_BLADE",
        bladeType: type,
        title: type,
        props,
      });
    }
    fireEvent.click(screen.getByText("folder"));
    await waitFor(() =>
      expect(topBlade()).toMatchObject({
        type: "repo-browser",
        props: { path: "src/lib" },
      }),
    );
  });
});

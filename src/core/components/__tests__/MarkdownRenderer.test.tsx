import { openUrl } from "@tauri-apps/plugin-opener";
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

  it("scrolls to the heading or footnote an in-page link points to", () => {
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function () {
      scrolled.push(this.textContent ?? "");
    };
    const { container } = renderMarkdown(
      "[toc](#set-up--run) [again](#usage-1) Note[^1]\n\n## Set up & Run\n\n## Usage\n\n## Usage\n\n[^1]: The footnote",
    );

    fireEvent.click(screen.getByText("toc"));
    fireEvent.click(screen.getByText("again"));
    fireEvent.click(screen.getByText("1"));

    expect(scrolled[0]).toBe("Set up & Run");
    expect(scrolled[1]).toBe("Usage");
    expect(scrolled[2]).toContain("The footnote");
    expect(
      container.querySelectorAll('[id="user-content-usage-1"]'),
    ).toHaveLength(1);
  });

  it("hands e-mail links to the system instead of looking them up in the repository", () => {
    renderMarkdown("[mail](mailto:security@example.test)");
    fireEvent.click(screen.getByText("mail"));

    expect(openUrl).toHaveBeenCalledWith("mailto:security@example.test");
    expect(mockCommands.listRepoFiles).not.toHaveBeenCalled();
  });

  it("shows images embedded as data URIs but no other data URI", () => {
    const { container } = renderMarkdown(
      "![dot](data:image/png;base64,iVBORw0KGgo=) [x](data:text/html,hi)",
    );
    expect(screen.getByRole("img", { name: "dot" })).toHaveAttribute(
      "src",
      "data:image/png;base64,iVBORw0KGgo=",
    );
    expect(container.innerHTML).not.toContain("data:text/html");
  });

  it("loads an external badge on request without following its link", () => {
    renderMarkdown(
      "[![build](https://img.example.test/b.svg)](https://ci.example.test)",
    );
    fireEvent.click(screen.getByRole("button", { name: /load external/ }));

    expect(screen.getByRole("img", { name: "build" })).toBeInTheDocument();
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("retries the image when the document changes to one that has it", async () => {
    mockCommands.readRepoFile.mockImplementation(async (path: string) =>
      path === "docs/ok.png"
        ? { status: "ok", data: { content: "aGk=", isBinary: true, size: 2 } }
        : { status: "error", error: { type: "PathNotFound", message: path } },
    );
    const { rerender } = renderMarkdown("![pic](gone.png)");
    expect(await screen.findByText("[image: pic]")).toBeInTheDocument();

    rerender(
      <MarkdownRenderer content="![pic](ok.png)" currentFilePath="docs/a.md" />,
    );
    expect(await screen.findByRole("img", { name: "pic" })).toBeInTheDocument();
  });
});

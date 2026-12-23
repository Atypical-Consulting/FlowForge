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

  describe("raw HTML", () => {
    it("shows what READMEs use, with the Markdown inside it", () => {
      const { container } = renderMarkdown(
        [
          '<p align="center">\n  <img src="data:image/png;base64,aGk=" width="120" alt="Logo">\n</p>',
          "Press <kbd>K</kbd> then<br>go",
          "<details open>\n<summary>More</summary>\n\n- a **bold** item\n\n</details>",
          '<table><tr><td align="center">\n\n**cell**\n\n</td></tr></table>',
        ].join("\n\n"),
      );

      expect(screen.getByRole("img", { name: "Logo" })).toHaveStyle({
        width: "120px",
      });
      expect(container.querySelector('p[align="center"] img')).not.toBeNull();
      expect(container.querySelector("kbd")).toHaveTextContent("K");
      expect(container.querySelector("br")).not.toBeNull();
      expect(
        container.querySelector("details[open] > ul strong"),
      ).toHaveTextContent("bold");
      expect(container.querySelector("td strong")).toHaveTextContent("cell");
    });

    it("lets a link reach an anchor written as <a name>", () => {
      const { container } = renderMarkdown('<a name="setup"></a>\n\ntext');
      expect(container.querySelector("#user-content-setup")).not.toBeNull();
      expect(container.querySelector("[name]")).toBeNull();
    });

    it("runs no script and keeps no handler, style, class or unsafe address", () => {
      const { container } = renderMarkdown(
        [
          "before",
          "<script>alert(1)</script>",
          '<img src="x.png" onerror="alert(1)" srcset="https://spy.test/a 2x">',
          '<picture><source srcset="https://spy.test/b"></picture>',
          '<a href="javascript:alert(1)" onclick="alert(1)">one</a>',
          '<a href="java&#10;script:alert(1)">two</a> <a href=" &#1;javascript:alert(1)">three</a>',
          '<a href="data:text/html,<b>x">four</a>',
          '<div style="position:fixed" class="fixed inset-0" id="root">five</div>',
          '<iframe src="https://spy.test"></iframe><object data="x"></object><embed src="x">',
          '<svg><a xlink:href="javascript:alert(1)"><circle onload="alert(1)"/></a></svg>',
          '<form action="https://spy.test"><button formaction="javascript:alert(1)">six</button></form>',
          '<base href="https://spy.test"><meta http-equiv="refresh" content="0"><link rel="stylesheet" href="https://spy.test">',
          "after",
        ].join("\n\n"),
      );

      expect(
        container.querySelector(
          "script, iframe, object, embed, svg, form, button, base, meta, link, style",
        ),
      ).toBeNull();
      for (const el of container.querySelectorAll("[data-markdown-root] *"))
        for (const { name, value } of el.attributes) {
          expect(name).not.toMatch(/^on|srcset|action|xlink/);
          expect(value).not.toMatch(/script:|spy\.test|text\/html|fixed/);
        }
      expect(container.querySelector("#root")).toBeNull();
      // Nothing of the text is lost
      for (const text of ["one", "two", "three", "four", "five", "six"])
        expect(container).toHaveTextContent(text);
      expect(container).toHaveTextContent("<script>alert(1)</script>");
      expect(container).toHaveTextContent(/^before.*after$/);
    });

    it("shows the source of broken HTML instead of losing the text after it", () => {
      const { container } = renderMarkdown(
        '<div title="\n\nswallowed **text**\n\n"> end',
      );
      expect(container).toHaveTextContent("swallowed text");
    });
  });
});

import { render, screen } from "../../../core/test-utils/render";

const mockCommands = vi.hoisted(() => ({
  readRepoFile: vi.fn().mockResolvedValue({
    status: "ok",
    data: { content: "# Hello World", isBinary: false, size: 13 },
  }),
}));

vi.mock("../../../bindings", () => ({
  commands: mockCommands,
}));

import { ViewerMarkdownBlade } from "./ViewerMarkdownBlade";

describe("ViewerMarkdownBlade", () => {
  it("renders without crashing", () => {
    const { container } = render(<ViewerMarkdownBlade filePath="README.md" />);
    expect(container.firstChild).not.toBeNull();
  });

  it("moves the focus to the document so that it scrolls from the keyboard", async () => {
    render(<ViewerMarkdownBlade filePath="README.md" />);
    const heading = await screen.findByRole("heading", { name: "Hello World" });
    expect(document.activeElement).toContainElement(heading);
    expect(document.activeElement).not.toBe(document.body);
  });
});

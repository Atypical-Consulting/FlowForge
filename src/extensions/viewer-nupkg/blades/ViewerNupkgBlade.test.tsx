import { render, screen } from "../../../core/test-utils/render";

const mockCommands = vi.hoisted(() => ({
  fetchNugetInfo: vi.fn(),
  readRepoFile: vi.fn().mockResolvedValue({
    status: "ok",
    data: { content: "", isBinary: true, size: 0 },
  }),
}));

vi.mock("../../../bindings", () => ({
  commands: mockCommands,
}));

import { ViewerNupkgBlade } from "./ViewerNupkgBlade";

describe("ViewerNupkgBlade", () => {
  it("renders without crashing", () => {
    const { container } = render(<ViewerNupkgBlade filePath="test.nupkg" />);
    expect(container.firstChild).not.toBeNull();
  });

  it("says when the package is not on NuGet.org", async () => {
    mockCommands.fetchNugetInfo.mockResolvedValue({
      status: "error",
      error: { type: "NotFound", message: "NuGet package not found" },
    });
    render(<ViewerNupkgBlade filePath="lib/Acme.Internal.1.2.0.nupkg" />);

    expect(
      await screen.findByText(/Package not found on NuGet\.org/),
    ).toBeInTheDocument();
  });
});

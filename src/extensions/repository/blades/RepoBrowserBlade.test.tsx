import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useGitOpsStore } from "../../../core/stores/domain/git-ops";
import { render, screen, waitFor } from "../../../core/test-utils/render";

const mockCommands = vi.hoisted(() => ({
  listRepoFiles: vi.fn(),
  readRepoFile: vi.fn(),
}));

vi.mock("../../../bindings", () => ({
  commands: mockCommands,
}));

import { ViewerPlaintextBlade } from "../../viewer-plaintext/blades/ViewerPlaintextBlade";
import { RepoBrowserBlade } from "./RepoBrowserBlade";

const file = (name: string) => ({ name, path: name, isDir: false, size: 1 });

describe("RepoBrowserBlade", () => {
  beforeEach(() => {
    mockCommands.listRepoFiles.mockResolvedValue({ status: "ok", data: [] });
  });

  it("renders without crashing", () => {
    const { container } = render(<RepoBrowserBlade />);
    expect(container.firstChild).not.toBeNull();
  });

  it("shows the files of the repository that is open now, not cached ones", async () => {
    const queryClient = new QueryClient();
    const show = (repoPath: string) => {
      useGitOpsStore.setState({ repoStatus: { repoPath } as never });
      mockCommands.listRepoFiles.mockResolvedValue({
        status: "ok",
        data: [file(`${repoPath}.txt`)],
      });
      mockCommands.readRepoFile.mockResolvedValue({
        status: "ok",
        data: { content: `content of ${repoPath}`, isBinary: false, size: 1 },
      });
      return render(
        <QueryClientProvider client={queryClient}>
          <RepoBrowserBlade />
          <ViewerPlaintextBlade filePath="README" />
        </QueryClientProvider>,
      );
    };

    const first = show("first");
    await screen.findByText("content of first");
    first.unmount();

    show("second");
    expect(await screen.findByText("content of second")).toBeInTheDocument();
    expect(await screen.findByText("second.txt")).toBeInTheDocument();
  });

  it("focuses the first entry once the directory has loaded", async () => {
    mockCommands.listRepoFiles.mockResolvedValue({
      status: "ok",
      data: [file("a.txt"), file("b.txt")],
    });
    render(<RepoBrowserBlade path="src" />);
    const first = await screen.findByRole("option", { name: /a\.txt/ });
    await waitFor(() => expect(first).toHaveFocus());
  });
});

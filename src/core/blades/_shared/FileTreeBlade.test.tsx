import { fireEvent, render, screen } from "../../test-utils/render";
import { FileTreeBlade } from "./FileTreeBlade";

const file = (path: string, status: "added" | "deleted" = "added") => ({
  path,
  oldPath: null,
  status,
  additions: 1,
  deletions: 0,
});

it("shows every file of a commit that turns a file into a folder", () => {
  render(
    <FileTreeBlade
      files={[file("lib", "deleted"), file("lib/a.ts")]}
      onSelectFile={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByTitle("Tree view"));
  expect(screen.getByTitle("lib")).toBeInTheDocument();
  expect(screen.getByTitle("lib/a.ts")).toBeInTheDocument();
});

it("tells files of the same name apart in the flat list", () => {
  render(
    <FileTreeBlade
      files={[file("src/a/index.ts"), file("src/b/index.ts")]}
      onSelectFile={vi.fn()}
    />,
  );
  expect(screen.getByText("src/a")).toBeInTheDocument();
  expect(screen.getByText("src/b")).toBeInTheDocument();
});

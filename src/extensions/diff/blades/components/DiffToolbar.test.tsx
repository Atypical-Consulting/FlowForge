import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { FilePaneControls } from "../types";
import { DiffToolbar } from "./DiffToolbar";

const pane: FilePaneControls = {
  filePath: "src/a.ts",
  staged: false,
  index: 0,
  total: 2,
  onNavigate: vi.fn(),
  onToggleStage: vi.fn(),
  isExpanded: false,
  onToggleExpand: vi.fn(),
};

it("stays on the tab that is already shown when it is clicked", () => {
  const onToggle = vi.fn();
  render(<DiffToolbar preview={{ isShown: false, onToggle }} />);
  fireEvent.click(screen.getByTitle("Show diff"));
  expect(onToggle).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTitle("Show rendered preview"));
  expect(onToggle).toHaveBeenCalledOnce();
});

it("moves among the files and says where it is", () => {
  render(<DiffToolbar pane={pane} />);
  expect(screen.getByText("1 / 2")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Previous file" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Next file" }));
  expect(pane.onNavigate).toHaveBeenCalledWith("next");
});

it("names what its button stages: the file", () => {
  const { rerender } = render(<DiffToolbar pane={pane} />);
  fireEvent.click(screen.getByRole("button", { name: "Stage file" }));
  expect(pane.onToggleStage).toHaveBeenCalledOnce();
  rerender(<DiffToolbar pane={{ ...pane, staged: true }} />);
  expect(screen.getByText("Unstage file")).toBeInTheDocument();
});

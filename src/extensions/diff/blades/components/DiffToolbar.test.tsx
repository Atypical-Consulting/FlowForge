import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DiffToolbar } from "./DiffToolbar";

it("stays on the tab that is already shown when it is clicked", () => {
  const onTogglePreview = vi.fn();
  render(
    <DiffToolbar
      inline
      onToggleInline={vi.fn()}
      collapseUnchanged
      onToggleCollapse={vi.fn()}
      isMarkdown
      showPreview={false}
      onTogglePreview={onTogglePreview}
    />,
  );
  fireEvent.click(screen.getByTitle("Show diff"));
  expect(onTogglePreview).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTitle("Show rendered preview"));
  expect(onTogglePreview).toHaveBeenCalledOnce();
});

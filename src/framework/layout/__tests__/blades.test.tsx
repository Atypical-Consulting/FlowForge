import { fireEvent, render, screen } from "@testing-library/react";
import { BladePanel } from "../BladePanel";

it("toggles focus mode from the title bar, not from its buttons", () => {
  const onToggle = vi.fn();
  render(
    <BladePanel title="Diff" showBack onToggleFocusMode={onToggle}>
      content
    </BladePanel>,
  );
  fireEvent.doubleClick(screen.getByRole("button", { name: "Go back" }));
  expect(onToggle).not.toHaveBeenCalled();
  fireEvent.doubleClick(screen.getByText("Diff"));
  expect(onToggle).toHaveBeenCalledOnce();
});

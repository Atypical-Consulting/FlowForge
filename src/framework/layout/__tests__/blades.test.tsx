import { fireEvent, render, screen } from "@testing-library/react";
import { BladePanel } from "../BladePanel";
import { BladeRenderer } from "../BladeRenderer";
import { registerBlade } from "../bladeRegistry";
import type { TypedBlade } from "../navigation/types";

it("toggles focus mode from the title bar, not from its buttons", () => {
  const onToggle = vi.fn();
  render(
    <BladePanel title="Diff" showBack onToggleFocusMode={onToggle}>
      content
    </BladePanel>,
  );
  fireEvent.doubleClick(screen.getByRole("button", { name: "Close blade" }));
  expect(onToggle).not.toHaveBeenCalled();
  fireEvent.doubleClick(screen.getByText("Diff"));
  expect(onToggle).toHaveBeenCalledOnce();
});

const blade = (type: string, id = "root") =>
  ({ id, type, title: type, props: {} }) as unknown as TypedBlade;

it("leaves the error of a workflow behind when switching to another", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  registerBlade({
    type: "broken",
    showBack: false,
    defaultTitle: "Broken",
    component: () => {
      throw new Error("boom");
    },
  });
  registerBlade({
    type: "sound",
    defaultTitle: "Sound",
    component: () => <p>all good</p>,
  });
  const { rerender } = render(
    <BladeRenderer blade={blade("broken")} goBack={() => {}} />,
  );
  expect(screen.getByText("boom")).toBeInTheDocument();
  // Nothing lies beneath a root blade.
  expect(screen.queryByRole("button", { name: "Go back" })).toBeNull();
  rerender(<BladeRenderer blade={blade("sound")} goBack={() => {}} />);
  expect(screen.getByText("all good")).toBeInTheDocument();
});

it("offers a way out of a page whose extension is disabled", () => {
  const goBack = vi.fn();
  render(<BladeRenderer blade={blade("gone", "id-1")} goBack={goBack} />);
  fireEvent.click(screen.getByRole("button", { name: "Go back" }));
  expect(goBack).toHaveBeenCalledOnce();
});

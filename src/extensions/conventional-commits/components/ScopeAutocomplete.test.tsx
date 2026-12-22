import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { ScopeAutocomplete } from "./ScopeAutocomplete";

const SCOPES = ["api", "app", "ui"];

function Harness({ onSubmit }: { onSubmit: () => void }) {
  const [scope, setScope] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <ScopeAutocomplete
        value={scope}
        onChange={setScope}
        onApplySuggestion={setScope}
        inferredScope={null}
        suggestions={SCOPES.filter((s) => s.includes(scope)).map((s) => ({
          scope: s,
          usageCount: 1,
        }))}
      />
    </form>
  );
}
const input = () => screen.getByPlaceholderText("e.g., auth, api, ui");

it("does not swallow Enter or keep a stale highlight once the text changes", () => {
  render(<Harness onSubmit={vi.fn()} />);
  fireEvent.focus(input());
  fireEvent.keyDown(input(), { key: "ArrowDown" });
  fireEvent.keyDown(input(), { key: "ArrowDown" });
  fireEvent.change(input(), { target: { value: "a" } });

  // Nothing is highlighted any more: Enter must submit, not pick "app".
  // fireEvent returns false when the default action was prevented.
  expect(fireEvent.keyDown(input(), { key: "Enter" })).toBe(true);
  expect(input()).toHaveValue("a");
});

it("closes on Tab after a scope was picked with the mouse", async () => {
  render(<Harness onSubmit={vi.fn()} />);
  fireEvent.focus(input());
  // As a browser does: mousedown on the list blurs the field unless prevented.
  if (fireEvent.mouseDown(screen.getByText("ui"))) fireEvent.blur(input());
  fireEvent.change(input(), { target: { value: "" } });
  expect(screen.getByText("api")).toBeInTheDocument();

  fireEvent.blur(input());
  await waitFor(() =>
    expect(screen.queryByText("api")).not.toBeInTheDocument(),
  );
});

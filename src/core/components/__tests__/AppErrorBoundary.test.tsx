import { render, screen } from "@testing-library/react";
import { AppErrorBoundary } from "../AppErrorBoundary";

it("offers to reload instead of leaving an empty window", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const Broken = () => {
    throw new Error("sidebar exploded");
  };
  render(
    <AppErrorBoundary>
      <Broken />
    </AppErrorBoundary>,
  );
  expect(screen.getByRole("alert")).toHaveTextContent("sidebar exploded");
  expect(screen.getByRole("button", { name: "Reload" })).toBeEnabled();
});

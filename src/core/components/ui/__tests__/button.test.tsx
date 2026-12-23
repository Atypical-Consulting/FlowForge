import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Button } from "../button";

it("keeps its name while only a spinner shows", () => {
  render(<Button loading>Sign in</Button>);
  expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();
});

it("says what it is doing", () => {
  render(
    <Button loading loadingText="Signing in...">
      Sign in
    </Button>,
  );
  expect(screen.getByRole("button", { name: "Signing in..." })).toBeDisabled();
});

import { useState } from "react";
import { getPrimaryScopes } from "../../../../core/lib/branchScopes";
import { fireEvent, render, screen } from "../../../../core/test-utils";
import { BranchScopeSelector } from "../BranchScopeSelector";

function Harness() {
  const [scope, setScope] = useState("local");
  return (
    <BranchScopeSelector
      scopes={getPrimaryScopes()}
      activeScopeId={scope}
      onChange={setScope}
    />
  );
}

it("walks through every scope with the arrow keys", () => {
  render(<Harness />);
  screen.getByRole("radio", { name: "Local" }).focus();

  fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
  expect(screen.getByRole("radio", { name: "Remote" })).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
  expect(screen.getByRole("radio", { name: "Recent" })).toBeChecked();
});
